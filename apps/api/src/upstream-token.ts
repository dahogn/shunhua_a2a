import * as oauth from 'oauth4webapi'
import { cardAddress, oauthTokenFetch, privateGatewayValue, CardError } from '@shunhua/a2a'
import type { UpstreamFactor } from '@shunhua/contracts'
import { GatewayError } from './diagnostics.js'
import { digest } from './key-storage.js'

type Client = Extract<UpstreamFactor, { type: 'oauth2' }>
type Grant = { value: string; expires: number; renew: number }
type Entry = { pending: Promise<Grant>; grant?: Grant; timer?: NodeJS.Timeout }
const grants = new Map<string, Entry>()
function keyOf(scope: string, factor: Client) {
  const { tokenUrl, clientId, clientSecret, clientAuth = 'basic', scopes } = factor
  return (
    scope + ':' + digest(JSON.stringify([tokenUrl, clientId, clientSecret, clientAuth, scopes]))
  )
}

function evict(key: string) {
  clearTimeout(grants.get(key)?.timer)
  grants.delete(key)
}

export function forgetTokens(scope: string) {
  for (const key of grants.keys()) if (key.startsWith(scope + ':')) evict(key)
}

async function request(factor: Client): Promise<Grant> {
  const endpoint = cardAddress(factor.tokenUrl)
  const as = { issuer: endpoint.origin, token_endpoint: endpoint.href }
  const client = { client_id: factor.clientId }
  const authenticate =
    factor.clientAuth === 'post' ? oauth.ClientSecretPost : oauth.ClientSecretBasic
  const started = Date.now()
  try {
    const response = await oauth.clientCredentialsGrantRequest(
      as,
      client,
      authenticate(factor.clientSecret),
      factor.scopes.length ? { scope: factor.scopes.join(' ') } : {},
      {
        signal: AbortSignal.timeout(8000),
        // 传输层强制 HTTPS，明文仅允许明确放行的回环测试地址。
        [oauth.allowInsecureRequests]: endpoint.protocol === 'http:',
        [oauth.customFetch]: (url, options) => oauthTokenFetch(url, options),
      },
    )
    const grant = await oauth.processClientCredentialsResponse(as, client, response)
    const value = grant.access_token
    if (
      grant.token_type !== 'bearer' ||
      !/^[A-Za-z0-9._~+/-]+=*$/.test(value) ||
      value.length > 8192 ||
      privateGatewayValue.test(value)
    )
      throw new GatewayError('TOKEN')
    if (
      grant.scope !== undefined &&
      factor.scopes.some((scope) => !grant.scope!.split(' ').includes(scope))
    )
      throw new GatewayError('TOKEN')
    const life = (grant.expires_in ?? 0) * 1000
    const expires = started + life
    if (expires > 8640000000000000 || (grant.expires_in !== undefined && expires <= Date.now()))
      throw new GatewayError('TOKEN')
    return {
      value,
      expires,
      renew: Math.min(started + 86400000, expires - Math.min(30000, life * 0.15)),
    }
  } catch (error) {
    if (error instanceof CardError && error.reason === 'POLICY') throw error
    throw new GatewayError('TOKEN')
  }
}

// 并发请求共用一次申请。无 expires_in 的令牌只供本轮使用。
export async function accessToken(scope: string | undefined, factor: Client) {
  if (!scope) return (await request(factor)).value
  const key = keyOf(scope, factor)
  const current = grants.get(key)
  if (current && (!current.grant || current.grant.renew > Date.now()))
    return (await current.pending).value
  if (current) evict(key)
  if (grants.size >= 1024) evict(grants.keys().next().value!)
  const entry: Entry = { pending: request(factor) }
  grants.set(key, entry)
  try {
    entry.grant = await entry.pending
    return entry.grant.value
  } finally {
    if (grants.get(key) === entry) {
      const ttl = (entry.grant?.renew ?? 0) - Date.now()
      if (ttl <= 0) evict(key)
      else entry.timer = setTimeout(evict, ttl, key).unref()
    }
  }
}

export function expiry(scope: string, factor: Client) {
  const time = grants.get(keyOf(scope, factor))?.grant?.expires
  return time ? new Date(time).toISOString() : undefined
}

export function invalidate(scope: string, factor: Client, authorization: string | undefined) {
  const key = keyOf(scope, factor)
  const entry = grants.get(key)
  if (entry?.grant && authorization === 'Bearer ' + entry.grant.value) evict(key)
}
