import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { expect, it, vi } from 'vitest'
import { previewCard, type Card } from '@shunhua/a2a'
import { agentSource, type UpstreamFactor } from '@shunhua/contracts'
import {
  authScope,
  authorize,
  configuration,
  credentialInfo,
  readAccess,
  recipient,
  satisfied,
  sealAccess,
  validateFactors,
} from './upstream-auth.js'
import { accessToken, expiry, invalidate } from './upstream-token.js'

const url = 'https://agent.example/service'
const tokenUrl = 'https://identity.example/token'
const oauth = {
  type: 'oauth2',
  tokenUrl,
  clientId: 'agent',
  clientSecret: randomUUID(),
  scopes: ['read'],
} as const
const key = { type: 'apiKey', name: 'X-Team-Key', location: 'header', value: randomUUID() } as const
const card: Card = {
  name: 'Test',
  description: 'Authentication',
  version: '1',
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  skills: [],
  capabilities: {},
  supportedInterfaces: [
    { protocolBinding: 'GRPC', url, protocolVersion: '1.0', tenant: 'tenant-a' },
  ],
  securitySchemes: {
    team: { apiKeySecurityScheme: { name: 'x-team-key', location: 'header' } },
    oauth: {
      oauth2SecurityScheme: {
        flows: { clientCredentials: { tokenUrl, scopes: { read: 'Read data' } } },
      },
    },
    mtls: { mtlsSecurityScheme: {} },
    unsafe: { apiKeySecurityScheme: { name: 'Host', location: 'header' } },
  },
  securityRequirements: [
    { schemes: { team: {}, oauth: { list: ['read'] } } },
    { schemes: { mtls: {} } },
    { schemes: { unsafe: {} } },
  ],
}
it('识别完整组合、可选项、权限范围及接收地址，拒绝同名头与跨协议参数', () => {
  const view = previewCard(card)
  const client = { ...oauth, scopes: ['read'] }
  expect(view.supportedOptions).toEqual([0, 1])
  expect(satisfied(view, [key])).toBe(false)
  expect(satisfied(view, [key, client])).toBe(true)
  expect(satisfied(view, [key, { ...client, scopes: [] }])).toBe(false)
  expect(satisfied(view, [key, { ...client, tokenUrl: url }])).toBe(false)
  const basic = { type: 'basic', username: 'service', password: randomUUID() } as const
  for (const factors of [
    [key, { ...key, name: 'x-team-key' }],
    [client, basic],
    [{ ...key, name: 'TraceParent' }],
    [{ ...key, location: 'cookie' }],
    [{ ...key, location: 'query' }],
    [{ ...key, name: 'grpc-timeout' }],
  ] as UpstreamFactor[][]) {
    expect(() => validateFactors(factors, url, true)).toThrow()
  }
  expect(() =>
    configuration({
      mode: 'configured',
      factors: [{ ...key, value: 'shu_agent_' + 'a'.repeat(43) }],
    }),
  ).toThrow()
  for (const value of ['\r\n', '\ud800'])
    expect(
      agentSource.safeParse({
        cardUrl: url,
        upstream: { mode: 'configured', factors: [{ ...key, value }] },
      }).success,
    ).toBe(false)
})

it('加密配置限制接收者、租户和传输协议，卡片凭证不进入业务请求', async () => {
  const scope = { cardUrl: url + '/card', cardAuthenticated: true, extendedUrl: null }
  const id = randomUUID()
  const config = {
    mode: 'configured' as const,
    url,
    cardUrl: scope.cardUrl,
    cardFactors: [key],
    factors: [{ type: 'basic' as const, username: 'guest', password: randomUUID() }],
    businessRoute: recipient(card),
  }
  const upstreamCipher = sealAccess(id, url, scope, config)
  const stored = { ...scope, card, upstreamCipher }
  const restored = readAccess(id, url, stored)!
  expect(upstreamCipher.includes(key.value)).toBe(false)
  expect(Object.keys((await authorize(restored.factors))!.headers!)).toEqual(['authorization'])
  expect(() => readAccess(randomUUID(), url, stored)).toThrow()
  for (const change of [{ tenant: 'tenant-b' }, { protocolBinding: 'JSONRPC' }]) {
    expect(() =>
      readAccess(id, url, {
        ...stored,
        card: { ...card, supportedInterfaces: [{ ...card.supportedInterfaces[0], ...change }] },
      }),
    ).toThrow()
  }
})

it('OAuth 客户端按空间服务隔离、合并并发、提前换发并拒绝缺失 scope', async () => {
  const scope = randomUUID()
  let requests = 0,
    denied = false,
    valid = true,
    noExpiry = false
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const data = new URLSearchParams(body)
    valid &&=
      data.get('client_secret') === oauth.clientSecret &&
      data.get('client_id') === 'agent' &&
      data.get('grant_type') === 'client_credentials' &&
      !req.headers.authorization
    requests++
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        access_token: randomUUID(),
        token_type: 'Bearer',
        expires_in: noExpiry ? undefined : 100,
        scope: denied ? 'other' : 'read',
      }),
    )
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error()
  const client = {
    ...oauth,
    clientAuth: 'post' as const,
    scopes: ['read'],
    tokenUrl: 'http://127.0.0.1:' + address.port + '/oauth',
  }
  vi.stubEnv('TRUSTED_OAUTH_TOKEN_URLS', client.tokenUrl)
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const values = await Promise.all(Array.from({ length: 6 }, () => accessToken(scope, client)))
    expect(new Set(values).size).toBe(1)
    expect(requests).toBe(1)
    expect(expiry(scope, client)).toBe(new Date(now + 100000).toISOString())
    await accessToken(randomUUID(), client)
    expect(requests).toBe(2)
    clock.mockReturnValue(now + 86000)
    const renewed = await accessToken(scope, client)
    expect(renewed !== values[0]).toBe(true)
    invalidate(scope, client, 'Bearer ' + values[0])
    await accessToken(scope, client)
    expect(requests).toBe(3)
    invalidate(scope, client, 'Bearer ' + renewed)
    denied = true
    await expect(accessToken(scope, client)).rejects.toMatchObject({ failure: 'TOKEN' })
    denied = false
    noExpiry = true
    await accessToken(scope, client)
    await accessToken(scope, client)
    expect(requests).toBe(6)
    expect(valid).toBe(true)
    noExpiry = false
    const control = { cardUrl: url + '/card', cardAuthenticated: true, extendedUrl: null }
    const id = randomUUID()
    const upstreamCipher = sealAccess(id, url, control, {
      mode: 'configured',
      url,
      cardUrl: control.cardUrl,
      businessRoute: recipient(card),
      cardFactors: [client],
      factors: [],
    })
    const cardScope = authScope(id, upstreamCipher) + ':card'
    await accessToken(cardScope, client)
    const info = credentialInfo(id, url, { ...control, card, upstreamCipher })
    expect(info.businessAuthenticated).toBe(false)
    expect(info.tokenExpiresAt).toBe(new Date(now + 186000).toISOString())
  } finally {
    clock.mockRestore()
    vi.unstubAllEnvs()
    server.close()
  }
})
