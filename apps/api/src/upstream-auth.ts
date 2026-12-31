import { createPrivateKey, X509Certificate } from 'node:crypto'
import { createSecureContext } from 'node:tls'
import {
  CardError,
  cardAddress,
  keySlot,
  service,
  privateGatewayValue,
  type Card,
  type CardPreview,
  type TransportAuth,
} from '@shunhua/a2a'
import {
  configuredAuth,
  type ConfiguredAuth,
  type ServerRegistration,
  type UpstreamFactor,
} from '@shunhua/contracts'
import { digest, openKey, sealKey, upstreamScope } from './key-storage.js'
import { accessToken, expiry, invalidate } from './upstream-token.js'

type Stored = Parameters<typeof upstreamScope>[2] & { upstreamCipher: string | null; card: unknown }
export type Access = ConfiguredAuth & { businessRoute?: string; extendedRoute?: string }
export function recipient(card: Card) {
  const { url, tenant, protocolBinding, protocolVersion } = service(card)
  return JSON.stringify([cardAddress(url).href, tenant ?? '', protocolBinding, protocolVersion])
}
type Factors = UpstreamFactor[]
const invalid = () => new CardError('请核对凭证组合、参数位置和目标协议', 'AUTH')

export function configuration(input: ServerRegistration['upstream']): ConfiguredAuth | undefined {
  if (!input || input.mode === 'anonymous') return
  if (privateGatewayValue.test(JSON.stringify(input))) throw invalid()
  if (input.mode === 'bearer') {
    const { url, cardUrl, extendedUrl, token } = input
    return { mode: 'configured', url, cardUrl, extendedUrl, factors: [{ type: 'bearer', token }] }
  }
  if (
    (input.cardFactors && !input.cardUrl) ||
    (input.extendedFactors && !input.extendedUrl) ||
    (input.cardUrl && !(input.cardFactors ?? input.factors).length) ||
    (input.extendedUrl && !(input.extendedFactors ?? input.factors).length)
  )
    throw invalid()
  return input
}

export function sealAccess(
  id: string,
  url: string,
  scope: Parameters<typeof upstreamScope>[2],
  access: Access,
) {
  const [factor] = access.factors
  const compact =
    access.factors.length === 1 &&
    factor.type === 'bearer' &&
    !access.cardFactors &&
    !access.extendedUrl
  const value = compact ? factor.token : JSON.stringify(access)
  return sealKey('upstream', upstreamScope(id, url, scope), value)
}

export function readAccess(id: string, url: string, current: Stored): Access | undefined {
  if (!current.upstreamCipher) return
  try {
    const value = openKey('upstream', upstreamScope(id, url, current), current.upstreamCipher)
    const cardUrl = current.cardAuthenticated ? current.cardUrl! : undefined
    const extendedUrl = current.extendedUrl ?? undefined
    const route = recipient(current.card as Card)
    if (!value.startsWith('{'))
      return {
        mode: 'configured',
        url,
        cardUrl,
        extendedUrl,
        businessRoute: route,
        factors: [{ type: 'bearer', token: value }],
      }
    const { businessRoute, extendedRoute, ...config } = JSON.parse(value)
    if (route !== businessRoute || (extendedUrl && typeof extendedRoute !== 'string'))
      throw invalid()
    const parsed = configuredAuth.parse(config)
    if (parsed.url !== url || parsed.cardUrl !== cardUrl || parsed.extendedUrl !== extendedUrl)
      throw invalid()
    return { ...parsed, businessRoute, extendedRoute }
  } catch {
    throw new CardError('无法读取上游凭证，请重新配置', 'AUTH')
  }
}

export function authScope(id: string, cipher: string) {
  return id + ':' + digest(cipher)
}

export function validateFactors(factors: Factors, url: string, grpc = false) {
  const slots = new Set<string>()
  for (const factor of factors) {
    let slot = 'header:authorization'
    if (factor.type === 'apiKey') {
      const { location, name, value } = factor
      const position = keySlot(location, name, grpc)
      if (!position) throw invalid()
      if (location === 'header' && (!/^[\x20-\x7E]+$/.test(value) || value.trim() !== value))
        throw invalid()
      if (location === 'cookie' && !/^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]+$/.test(value))
        throw invalid()
      slot = position
    }
    if (factor.type === 'oauth2') {
      const endpoint = cardAddress(factor.tokenUrl)
      if (endpoint.href.includes(factor.clientSecret)) throw invalid()
    }
    if (factor.type === 'mtls') {
      slot = 'tls'
      if (!url.startsWith('https:')) throw invalid()
      try {
        const cert = new X509Certificate(factor.cert)
        if (
          !cert.checkPrivateKey(createPrivateKey(factor.key)) ||
          cert.validFromDate.getTime() > Date.now() ||
          cert.validToDate.getTime() <= Date.now()
        )
          throw invalid()
        if (factor.ca) new X509Certificate(factor.ca)
        createSecureContext({ key: factor.key, cert: factor.cert, ca: factor.ca })
      } catch {
        throw new CardError('请检查客户端证书、私钥和有效期', 'AUTH')
      }
    }
    if (slots.has(slot)) throw invalid()
    slots.add(slot)
  }
}

export function tlsFor(factors: Factors) {
  const factor = factors.find((f) => f.type === 'mtls')
  if (factor) {
    if (new X509Certificate(factor.cert).validToDate.getTime() <= Date.now())
      throw new CardError('请检查客户端证书、私钥和有效期', 'AUTH')
    return { cert: factor.cert, key: factor.key, ca: factor.ca }
  }
}

export function confidentialValues(factors: Factors) {
  return factors.flatMap((f) => {
    switch (f.type) {
      case 'apiKey':
        return [
          f.value,
          encodeURIComponent(f.value),
          new URLSearchParams([['', f.value]]).toString().slice(1),
        ]
      case 'basic':
        return [f.password, Buffer.from(f.username + ':' + f.password).toString('base64')]
      case 'oauth2':
        return [f.clientSecret]
      case 'mtls':
        return [f.key.trim()]
      case 'bearer':
        return [f.token]
    }
  })
}

export async function authorize(
  factors: Factors,
  scope?: string,
): Promise<TransportAuth | undefined> {
  if (!factors.length) return
  const headers: Record<string, string> = Object.create(null)
  const cookies: string[] = []
  const secrets = confidentialValues(factors)
  const auth: TransportAuth = { headers, secrets, tls: tlsFor(factors) }
  for (const f of factors) {
    if (f.type === 'bearer') headers.authorization = 'Bearer ' + f.token
    if (f.type === 'basic')
      headers.authorization =
        'Basic ' + Buffer.from(f.username + ':' + f.password).toString('base64')
    if (f.type === 'apiKey') {
      if (f.location === 'header') headers[f.name.toLowerCase()] = f.value
      if (f.location === 'cookie') cookies.push(f.name + '=' + f.value)
      if (f.location === 'query') {
        auth.query ??= Object.create(null) as Record<string, string>
        auth.query[f.name] = f.value
      }
    }
    if (f.type === 'oauth2') {
      const token = await accessToken(scope, f)
      secrets.push(token)
      headers.authorization = 'Bearer ' + token
    }
  }
  if (cookies.length) headers.cookie = cookies.join('; ')
  return auth
}

export function rejected(scope: string, factors: Factors, auth?: TransportAuth) {
  const oauth = factors.find((f) => f.type === 'oauth2')
  if (oauth) invalidate(scope, oauth, auth?.headers?.authorization)
}

type Secured = Pick<Card, 'security' | 'securityRequirements'>
export function satisfied(view: CardPreview, factors: Factors, item: Secured = view.card) {
  const legacy =
    view.selectedIndex !== null &&
    view.interfaces[view.selectedIndex].protocolVersion.startsWith('0.3')
  const modern = item.securityRequirements?.map((r) => r.schemes)
  const choices = legacy ? (item.security ?? modern) : (modern ?? item.security)
  if (!choices?.length) return true
  return choices.some((group) => {
    const remaining = new Set(factors)
    return Object.entries(group).every(([name, requirement]) => {
      if (!Object.hasOwn(view.schemes, name)) return false
      const scheme = view.schemes[name]
      const scopes: string[] = Array.isArray(requirement) ? requirement : (requirement.list ?? [])
      for (const f of remaining) {
        let matches = false
        if (f.type === 'mtls') matches = scheme.type === 'mutualTLS'
        if (f.type === 'basic')
          matches = scheme.type === 'http' && scheme.scheme?.toLowerCase() === 'basic'
        if (f.type === 'bearer') matches = scheme.bearer
        if (f.type === 'oauth2')
          matches =
            scheme.bearer ||
            (!!scheme.clientCredentials &&
              !!scheme.tokenUrl &&
              URL.parse(scheme.tokenUrl)?.href === URL.parse(f.tokenUrl)?.href &&
              scopes.every((scope) => f.scopes.includes(scope)))
        if (f.type === 'apiKey')
          matches =
            scheme.type === 'apiKey' &&
            f.location === (scheme.location ?? scheme.in) &&
            (f.location === 'header'
              ? f.name.toLowerCase() === scheme.name?.toLowerCase()
              : f.name === scheme.name)
        if (matches) {
          remaining.delete(f)
          return true
        }
      }
      return false
    })
  })
}

export function credentialInfo(id: string, url: string, current: Stored) {
  if (!current.upstreamCipher) return {}
  try {
    const a = readAccess(id, url, current)!
    const factors = [...a.factors, ...(a.cardFactors ?? []), ...(a.extendedFactors ?? [])]
    const certificateDates = factors
      .filter((f) => f.type === 'mtls')
      .map((f) => new X509Certificate(f.cert).validToDate.toISOString())
    const scope = authScope(id, current.upstreamCipher)
    const tokenDates = (factors: Factors, suffix: string) =>
      factors.flatMap((factor) => {
        if (factor.type !== 'oauth2') return []
        const date = expiry(scope + suffix, factor)
        return date ? [date] : []
      })
    const expires = [
      ...tokenDates(a.factors, ''),
      ...(a.cardUrl ? tokenDates(a.cardFactors ?? a.factors, ':card') : []),
      ...(a.extendedUrl ? tokenDates(a.extendedFactors ?? a.factors, ':extended') : []),
    ]
    return {
      authTypes: [...new Set(factors.map((f) => f.type))],
      businessAuthenticated: !!a.factors.length,
      certificateExpiresAt: certificateDates.sort()[0],
      tokenExpiresAt: expires.sort()[0],
    }
  } catch {
    return {}
  }
}
