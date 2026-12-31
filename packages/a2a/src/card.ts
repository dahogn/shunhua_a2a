import { privateGatewayValue } from './private-values.js'
import { A2A_PROTOCOL_VERSION, AgentCard } from '@a2a-js/sdk'
import { isIP } from 'node:net'
import { z } from 'zod'
import { cardAddress, CardError, download, isPublic } from './download.js'
import { declaredForms } from './input-schemas.js'
import type { TransportAuth } from './transport.js'

const text = z.string().regex(/\S/)
const strings = z.array(text)
const link = z.url({ protocol: /^https?$/ }).refine((value) => {
  const url = new URL(value)
  return !url.username && !url.password
})
const serviceUrl = link.refine((value) => {
  const url = new URL(value)
  return !url.href.includes('?') && !url.href.includes('#')
})
const requirements = z
  .array(
    z.strictObject({
      schemes: z.record(text, z.object({ list: strings.optional() })).default({}),
    }),
  )
  .optional()

const legacySecurity = z.array(z.record(text, strings)).optional()
const skill = z.object({
  id: text,
  name: text,
  description: text,
  tags: strings,
  examples: strings.optional(),
  inputModes: strings.optional(),
  outputModes: strings.optional(),
})
// 只投影可公开的描述字段。上游路由、认证、签名及未知扩展不能随对象展开进入网关。
export const publicFields = z.object({
  name: text,
  description: text,
  version: text,
  provider: z.object({ organization: text, url: link }).optional(),
  documentationUrl: link.optional(),
  iconUrl: link.optional(),
  defaultInputModes: strings,
  defaultOutputModes: strings,
  skills: z.array(skill),
})

// SDK 的 protobuf 解码器会强制转换类型和补默认值，先检查原始 JSON 的必填字段。
const schema = publicFields
  .extend({
    protocolVersion: text.optional(),
    url: serviceUrl.optional(),
    preferredTransport: text.optional(),
    additionalInterfaces: z.array(z.object({ url: serviceUrl, transport: text })).optional(),
    supportedInterfaces: z
      .array(
        z.object({
          protocolVersion: z.string().regex(/^\d+\.\d+(?:\.\d+)?$/),
          protocolBinding: text,
          url: serviceUrl,
          tenant: z.string().optional(),
        }),
      )
      .default([]),
    supportsAuthenticatedExtendedCard: z.boolean().optional(),
    capabilities: z.object({
      streaming: z.boolean().optional(),
      pushNotifications: z.boolean().optional(),
      extendedAgentCard: z.boolean().optional(),
      extensions: z
        .array(
          z.object({
            uri: text,
            description: z.string().optional(),
            required: z.boolean().optional(),
          }),
        )
        .optional(),
    }),
    security: legacySecurity,
    securitySchemes: z.record(text, z.record(text, z.unknown())).optional(),
    securityRequirements: requirements,
    skills: z
      .array(skill.extend({ security: legacySecurity, securityRequirements: requirements }))
      .refine((skills) => new Set(skills.map((s) => s.id)).size === skills.length),
  })
  .refine(
    (c) =>
      c.supportedInterfaces.length ||
      (c.protocolVersion && (c.url || c.additionalInterfaces?.length)),
  )

export type Card = z.infer<typeof schema>

// 仅公开卡片中可以直接协商的 HTTPS 标识。参数和描述可能含上游配置。
export function publicExtensions(card: Card) {
  const declared = card.capabilities.extensions ?? []
  if (!declared.length) return []
  const routes = new Set(routing(card).interfaces.map(({ url }) => URL.parse(url)?.href))
  return declared.flatMap(({ uri, required }) => {
    const url = URL.parse(uri)
    if (
      !url ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      /[^\x21-\x7e]|[,?#\\]|shl_[\w+/]{40}/.test(uri) ||
      uri.length > 2048 ||
      routes.has(url.href)
    )
      return []
    const host = url.hostname.replace(/^\[|\]$|\.$/g, '')
    if (
      isIP(host)
        ? !isPublic(host)
        : !host.includes('.') || /\.(localhost|internal|local)$/i.test(host)
    )
      return []
    return [{ uri, ...(required && { required }) }]
  })
}

export function legacyVersion(version: string) {
  return /^0\.3(?:\.\d+)?$/.test(version)
}

function routing(card: Card) {
  const interfaces = [...card.supportedInterfaces]
  const legacy = [...(card.additionalInterfaces ?? [])]
  if (card.url) legacy.unshift({ url: card.url, transport: card.preferredTransport ?? 'JSONRPC' })
  const version = card.protocolVersion ?? '未声明'
  const seen = new Set(
    interfaces
      .filter((i) => i.protocolVersion === version)
      .map((i) => i.url + '\n' + i.protocolBinding),
  )
  for (const { url, transport } of legacy) {
    const key = url + '\n' + transport
    if (seen.has(key)) continue
    seen.add(key)
    interfaces.push({ url, protocolVersion: version, protocolBinding: transport })
  }
  const selected = interfaces.find(
    (item, index) =>
      (index < card.supportedInterfaces.length &&
        item.protocolVersion === A2A_PROTOCOL_VERSION &&
        ['JSONRPC', 'HTTP+JSON', 'GRPC'].includes(item.protocolBinding)) ||
      (item.protocolBinding === 'JSONRPC' && legacyVersion(item.protocolVersion) && !item.tenant),
  )
  return { interfaces, selected }
}

export function selectedInterface(card: Card) {
  return routing(card).selected
}

export function sharesLegacyEndpoint(card: Card, url: string) {
  return routing(card).interfaces.some(
    (item) =>
      item.url === url &&
      item.protocolBinding === 'JSONRPC' &&
      legacyVersion(item.protocolVersion) &&
      !item.tenant,
  )
}

const schemeTypes = {
  httpAuthSecurityScheme: 'http',
  apiKeySecurityScheme: 'apiKey',
  oauth2SecurityScheme: 'oauth2',
  openIdConnectSecurityScheme: 'openIdConnect',
  mtlsSecurityScheme: 'mutualTLS',
}
const schemeInfo = z.object({
  type: text.optional(),
  scheme: text.optional(),
  description: z.string().optional(),
  name: text.optional(),
  in: text.optional(),
  location: text.optional(),
})
const clientFlow = z.object({
  flows: z.object({
    clientCredentials: z.object({
      tokenUrl: serviceUrl,
      scopes: z.record(text, z.string()).optional(),
    }),
  }),
})
function describeScheme(raw: Record<string, unknown>) {
  const entries = Object.entries(schemeTypes).filter(([key]) => Object.hasOwn(raw, key))
  const entry = entries.length === 1 ? entries[0] : undefined
  const info = schemeInfo.safeParse(entry ? raw[entry[0]] : raw).data
  const type = entries.length > 1 ? 'unknown' : (entry?.[1] ?? info?.type ?? 'unknown')
  const flow =
    type === 'oauth2'
      ? clientFlow.safeParse(entry ? raw[entry[0]] : raw).data?.flows.clientCredentials
      : undefined
  return {
    ...info,
    type,
    bearer: type === 'http' && info?.scheme?.toLowerCase() === 'bearer',
    ...(flow && {
      clientCredentials: true,
      tokenUrl: flow.tokenUrl,
      scopes: Object.keys(flow.scopes ?? {}),
    }),
  }
}

function authentication(card: Card, selected = selectedInterface(card)) {
  const modern = card.securityRequirements?.map((r) => r.schemes ?? {})
  const options =
    selected && legacyVersion(selected.protocolVersion)
      ? (card.security ?? modern)
      : (modern ?? card.security)
  return {
    options,
    anonymous: !options?.length || options.some((option) => !Object.keys(option).length),
  }
}

export function allowsAnonymous(card: Card) {
  return authentication(card).anonymous
}

const reserved =
  /^(?:host|connection|keep-alive|upgrade|transfer-encoding|content-.*|expect|te|trailer|accept.*|user-agent|cookie|set-cookie|proxy-.*|forwarded|via|x-forwarded-.*|x-real-ip|x-original-.*|x-rewrite-.*|x-http-method.*|origin|referer|range|traceparent|tracestate|baggage|grpc-.*|a2a-.*|x-a2a-.*|x-shunhua.*|sec-.*|.*-bin)$/i

export function keySlot(location: string | undefined, name: string, grpc = false) {
  if (location === 'header' && /^(?:x-)?idempotency-key$/i.test(name.replaceAll('_', '-'))) return
  if (!/^[A-Za-z0-9][A-Za-z0-9._~-]{0,126}$/.test(name)) return
  if (grpc && (location !== 'header' || name.includes('~'))) return
  if (location === 'header' && !reserved.test(name.replaceAll('_', '-')))
    return 'header:' + name.toLowerCase()
  if (
    location === 'query' &&
    !/^(?:a2a-.*|pageSize|pageToken|contextId|status|historyLength|includeArtifacts|statusTimestampAfter)$/i.test(
      name,
    )
  )
    return 'query:' + name
  if (location === 'cookie') return 'cookie:' + name
}

export function previewCard(source: Card) {
  const { securitySchemes, ...card } = schema.parse(source)
  const schemes = Object.fromEntries(
    Object.entries(securitySchemes ?? {}).map(([key, value]) => [key, describeScheme(value)]),
  )
  const { interfaces, selected } = routing(card)
  const { options: auth, anonymous } = authentication(card, selected)
  const supportedOptions: number[] = []
  auth?.forEach((option, index) => {
    const slots = new Set<string>()
    const supported = Object.keys(option).every((key) => {
      const scheme = Object.hasOwn(schemes, key) ? schemes[key] : undefined
      if (!scheme) return false
      let slot: string
      if (
        scheme.bearer ||
        (scheme.type === 'http' && scheme.scheme?.toLowerCase() === 'basic') ||
        scheme.clientCredentials
      )
        slot = 'header:authorization'
      else if (scheme.type === 'mutualTLS' && selected?.url.startsWith('https:')) slot = 'tls'
      else if (scheme.type === 'apiKey' && scheme.name) {
        const position = keySlot(
          scheme.location ?? scheme.in,
          scheme.name,
          selected?.protocolBinding === 'GRPC',
        )
        if (!position) return false
        slot = position
      } else return false
      if (slots.has(slot)) return false
      slots.add(slot)
      return true
    })
    if (supported) supportedOptions.push(index)
  })
  const visible = new Set(publicExtensions(card).map(({ uri }) => uri))
  let reason: string | null = null
  if (!selected) {
    const offered = [...new Set(interfaces.map((i) => i.protocolVersion + ' ' + i.protocolBinding))]
    reason =
      '卡片声明了 ' +
      offered.join('、') +
      '，需要 A2A 1.0 JSON-RPC、HTTP+JSON、gRPC 或 0.3（无租户）JSON-RPC 接口。'
  } else if (!anonymous && !supportedOptions.length) {
    reason = '上游强制认证要求无法满足，请检查认证方式与接口协议。'
  } else if (card.capabilities.extensions?.some((ext) => ext.required && !visible.has(ext.uri))) {
    reason = '必需扩展需要可公开协商的 HTTPS 标识。'
  }
  return {
    card,
    forms: declaredForms(source),
    schemes,
    supportedOptions,
    anonymous,
    interfaces,
    selectedIndex: selected ? interfaces.indexOf(selected) : null,
    reason,
  }
}

export type CardPreview = ReturnType<typeof previewCard>

export function parseCard(source: string) {
  try {
    const raw = JSON.parse(source, (key, value) => {
      if (
        key === '__proto__' ||
        key.includes('\0') ||
        !key.isWellFormed() ||
        (typeof value === 'number' && !Number.isFinite(value)) ||
        (typeof value === 'string' && (value.includes('\0') || !value.isWellFormed()))
      )
        throw new Error()
      return value
    })
    if (privateGatewayValue.test(JSON.stringify(raw))) throw new Error()
    const parsed = schema.parse(raw)
    const { name, description, skills } = AgentCard.fromJSON(parsed)
    const search = [
      name,
      description,
      ...skills.flatMap((s) => [s.id, s.name, s.description, ...s.tags]),
    ].join('\n')
    // 保留线上的完整卡片，包括扩展、签名和接口优先顺序。
    return { card: { supportedInterfaces: [], ...raw } as Card, search }
  } catch {
    throw new CardError('地址返回的内容不是有效的 A2A Agent Card')
  }
}

export async function fetchCard(value: string, auth?: TransportAuth) {
  const url = cardAddress(value)
  try {
    return { cardUrl: url.href, ...parseCard(await download(url, auth)) }
  } catch (error) {
    if (error instanceof CardError) throw error
    throw new CardError('无法连接到 Agent Card，请检查地址和服务状态', 'CARD', { cause: error })
  }
}
