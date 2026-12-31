import type { AgentPreview, ServerRegistration, UpstreamFactor } from '@shunhua/contracts'

type Scheme = AgentPreview['schemes'][string]
export type Method = UpstreamFactor['type']
export type Choice = { id: string; factors: UpstreamFactor[] }
export type Draft = {
  business?: Choice
  card?: 'reuse' | UpstreamFactor[]
  extension?: UpstreamFactor[]
}

export const names = {
  bearer: 'Bearer Token',
  apiKey: 'API Key',
  basic: 'HTTP Basic',
  oauth2: 'OAuth 2.0 · Client Credentials',
  mtls: 'mTLS',
} satisfies Record<Method, string>

export function emptyFactor(type: Method): UpstreamFactor {
  switch (type) {
    case 'bearer':
      return { type, token: '' }
    case 'basic':
      return { type, username: '', password: '' }
    case 'apiKey':
      return { type, location: 'header', name: 'X-API-Key', value: '' }
    case 'oauth2':
      return { type, tokenUrl: '', clientId: '', clientSecret: '', scopes: [] }
    case 'mtls':
      return { type, cert: '', key: '' }
  }
}

export function fromScheme(
  info: Scheme | undefined,
  scopes: string[] = [],
): UpstreamFactor | undefined {
  if (!info) return
  if (info.bearer) return emptyFactor('bearer')
  if (info.type === 'http' && info.scheme?.toLowerCase() === 'basic') return emptyFactor('basic')
  if (info.type === 'mutualTLS') return emptyFactor('mtls')
  if (info.type === 'apiKey') {
    const location = info.location ?? info.in
    if (location === 'query' || location === 'cookie' || location === 'header') {
      return { type: 'apiKey', location, name: info.name ?? '', value: '' }
    }
  }
  if (info.type === 'oauth2' && info.clientCredentials) {
    return { type: 'oauth2', tokenUrl: info.tokenUrl ?? '', clientId: '', clientSecret: '', scopes }
  }
}

export function suggestedChoices(preview?: AgentPreview): Choice[] {
  if (!preview || preview.selectedIndex === null) return []
  const { card, schemes, interfaces, selectedIndex } = preview
  const legacy = interfaces[selectedIndex].protocolVersion.startsWith('0.3')
  const modern = card.securityRequirements?.map((r) => r.schemes)
  const options = legacy ? (card.security ?? modern) : (modern ?? card.security)
  return (options ?? []).flatMap((option, index) => {
    if (preview.supportedOptions && !preview.supportedOptions.includes(index)) return []
    const factors: UpstreamFactor[] = []
    for (const [name, scope] of Object.entries(option ?? {})) {
      const factor = fromScheme(schemes[name], Array.isArray(scope) ? scope : scope.list)
      if (!factor) return []
      factors.push(factor)
    }
    return factors.length ? [{ id: 'scheme-' + index, factors }] : []
  })
}

function complete(factor: UpstreamFactor) {
  switch (factor.type) {
    case 'bearer':
      return !!factor.token.trim()
    case 'apiKey':
      return !!factor.name.trim() && !!factor.value.trim()
    case 'basic':
      return !!factor.username.trim() && !!factor.password
    case 'oauth2':
      return !!factor.tokenUrl.trim() && !!factor.clientId.trim() && !!factor.clientSecret
    case 'mtls':
      return !!factor.cert && !!factor.key
  }
}

export function ready(factors: UpstreamFactor[]) {
  return factors.length > 0 && factors.every(complete)
}

function normalize(factors: UpstreamFactor[]) {
  return factors.map((f) => {
    if (f.type === 'bearer') return { ...f, token: f.token.trim() }
    if (f.type === 'oauth2') return { ...f, scopes: f.scopes.filter(Boolean) }
    return f
  })
}

// 只有明确授权的地址才参与对应阶段。仅读取初始卡片时不提交其他用途的凭证。
export function upstream(
  { business, card, extension }: Draft & { business: Choice },
  cardUrl: string,
  url?: string,
  extendedUrl?: string,
): ServerRegistration['upstream'] {
  if (business.id === 'keep') return
  if (!url && !card) return { mode: 'anonymous' }
  const factors = url || card === 'reuse' ? normalize(business.factors) : []
  if (!factors.length && !card && !extension) return { mode: 'anonymous' }
  return {
    mode: 'configured',
    url,
    factors,
    cardUrl: card ? URL.parse(cardUrl)?.href : undefined,
    cardFactors: card && card !== 'reuse' ? normalize(card) : undefined,
    extendedUrl,
    extendedFactors: extendedUrl && extension ? normalize(extension) : undefined,
  }
}
