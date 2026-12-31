import { privateGatewayValue } from './private-values.js'
import { lookup as resolveHost } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { createSecureContext } from 'node:tls'
import { isIP } from 'node:net'
import { A2A_PROTOCOL_VERSION, A2A_VERSION_HEADER } from '@a2a-js/sdk'
import { LEGACY_HTTP_EXTENSION_HEADER } from '@a2a-js/sdk/compat/v0_3'
import ipaddr from 'ipaddr.js'
import { httpPool } from './http-pool.js'
import type { PoolScope, TransportAuth } from './transport.js'

export class CardError extends Error {
  constructor(
    message: string,
    readonly reason:
      'CARD' | 'POLICY' | 'AUTH' | 'UPSTREAM_DENIED' | 'HTTP' | 'CONNECTION' = 'CARD',
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

export function cardAddress(value: string) {
  const url = URL.parse(value)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    privateGatewayValue.test(url.href) ||
    url.href.includes('?') ||
    url.href.includes('#') ||
    url.href.length > 2048
  )
    throw new CardError('请填写不含凭证、查询参数或片段的 HTTP(S) 卡片地址')
  return url
}

export function isPublic(address: string) {
  const ip = ipaddr.parse(address)
  return (
    ip.range() === 'unicast' && (ip.kind() === 'ipv4' || ip.match(ipaddr.parseCIDR('2000::/3')))
  )
}

const limit = 512 * 1024

const blocked = () => new CardError('该地址受网络策略限制，请使用公网地址或联系管理员', 'POLICY')
type Destination = 'card' | 'rpc' | 'token'
function policy(url: URL, destination: Destination) {
  const allowed = {
    rpc: process.env.TRUSTED_AGENT_RPC_URLS,
    card: process.env.TRUSTED_AGENT_CARD_URLS,
    token: process.env.TRUSTED_OAUTH_TOKEN_URLS,
  }
  const trusted = allowed[destination]?.split(',').some((item) => item.trim() === url.href)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (!trusted && isIP(hostname) && !isPublic(hostname)) throw blocked()
  const local =
    trusted &&
    !isIP(hostname) &&
    process.env.TRUSTED_AGENT_LOOPBACK_HOSTS?.split(',').includes(hostname)
  return { trusted, host: local ? '127.0.0.1' : hostname }
}

// 系统 DNS 和 grpc-js 的状态监听都没有 signal 参数。中止时停止等待，
// 将建连与发包放在检查之后，晚到的结果只能结束当前 Promise。
export async function waiting<T>(signal: AbortSignal, result: Promise<T>) {
  const cancelled = Promise.withResolvers<never>()
  const abort = () => cancelled.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  try {
    return await Promise.race([result, cancelled.promise])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

// 放行的是内网服务地址。服务迁移或 DNS 改变后，不能把明文凭证发送到公网 IP。
const internalRanges = new Set([
  'loopback',
  'private',
  'uniqueLocal',
  'carrierGradeNat',
  'linkLocal',
])
function requireHttps(destination: Destination) {
  const reason =
    destination === 'token'
      ? 'OAuth 令牌地址需要 HTTPS，测试时可使用已放行的回环地址'
      : '请使用 HTTPS 或已放行的内网地址'
  return new CardError(reason, 'POLICY')
}
async function checkedAddresses(url: URL, destination: Destination, privateOnly = false) {
  const { trusted, host } = policy(url, destination)
  const plaintext = url.protocol !== 'https:' && (privateOnly || destination === 'token')
  if (plaintext && !trusted) throw requireHttps(destination)
  const addresses = await resolveHost(host, { all: true, order: 'ipv4first' })
  if (!addresses.length || (!trusted && addresses.some((item) => !isPublic(item.address))))
    throw blocked()
  if (
    plaintext &&
    !addresses.every(({ address }) => {
      const range = ipaddr.process(address).range()
      return destination === 'token' ? range === 'loopback' : internalRanges.has(range)
    })
  )
    throw requireHttps(destination)
  return addresses
}

// gRPC 用检查过的 IP 创建通道，原始主机名仅用于 TLS 和 :authority。
export async function grpcAddress(url: URL) {
  const addresses = await checkedAddresses(url, 'rpc', true)
  const { address, family } = addresses[0]
  const port = url.port || (url.protocol === 'https:' ? 443 : 80)
  return family === 6 ? `ipv6:[${address}]:${port}` : `ipv4:${address}:${port}`
}

async function pinnedRequest(
  url: URL,
  signal: AbortSignal,
  destination: Destination,
  auth?: TransportAuth,
) {
  signal.throwIfAborted()
  const tls = auth?.tls
  const secure = url.protocol === 'https:'
  if (tls && !secure) throw blocked()
  const addresses = await waiting(
    signal,
    checkedAddresses(url, destination, !!(auth?.headers || auth?.query)),
  )
  signal.throwIfAborted()
  const options: https.RequestOptions = {
    signal,
    ...(secure && { rejectUnauthorized: true }),
    ...(tls && {
      secureContext: createSecureContext({ cert: tls.cert, key: tls.key, ca: tls.ca }),
    }),
    // 只返回本次已核验的地址，不在建连时重新解析。
    lookup(_name, options, done) {
      if (options.all) return done(null, addresses)
      done(null, addresses[0].address, addresses[0].family)
    },
  }
  return { addresses, options, request: secure ? https.request : http.request }
}

function requestPath(url: URL, rest?: { path: string }, auth?: TransportAuth) {
  const path = rest ? url.pathname.replace(/\/$/, '') + rest.path : url.pathname
  if (!auth?.query) return path
  const [base, search] = path.split('?')
  const query = new URLSearchParams(search)
  for (const [key, value] of Object.entries(auth.query)) {
    if (query.has(key)) throw blocked()
    query.set(key, value)
  }
  return base + '?' + query.toString()
}

export async function connect(
  url: URL,
  signal: AbortSignal,
  options?:
    | { card: true; auth?: TransportAuth; body?: never; extensions?: never }
    | {
        body?: string
        connected?: () => void
        pool?: PoolScope
        traceparent?: string
        auth?: TransportAuth
        extensions?: string
        invocationLink?: string
        legacy?: boolean
        stream?: boolean
        rest?: { method: string; path: string }
      }
    | { body?: never; auth?: TransportAuth; extensions?: never; probe: true; legacy?: boolean },
) {
  signal.throwIfAborted()
  const rpc = options && !('card' in options) ? options : undefined
  // 即使有空闲连接，也先按本次授权重新解析和检查，再选取完全匹配的池。
  const tls = options?.auth?.tls
  const auth = rpc && 'probe' in rpc ? undefined : options?.auth
  const {
    addresses,
    options: pinned,
    request,
  } = await pinnedRequest(url, signal, rpc ? 'rpc' : 'card', options?.auth)
  const rest = rpc && 'rest' in rpc ? rpc.rest : undefined
  const path = requestPath(url, rest, auth)
  const pool = httpPool(
    url,
    addresses,
    rpc && !('probe' in rpc) && !auth?.query ? rpc.pool : undefined,
    tls,
  )

  const secure = url.protocol === 'https:'
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = request(
      url,
      {
        agent: pool?.agent ?? false,
        ...pinned,
        method: rpc ? ('probe' in rpc ? 'OPTIONS' : (rest?.method ?? 'POST')) : 'GET',
        path,
        headers: {
          ...(!rpc?.legacy && { [A2A_VERSION_HEADER]: A2A_PROTOCOL_VERSION }),
          Accept: rpc && !('probe' in rpc) && rpc.stream ? 'text/event-stream' : 'application/json',
          ...(rpc && { 'Content-Type': 'application/json' }),
          ...(rpc?.extensions && {
            [rpc.legacy ? LEGACY_HTTP_EXTENSION_HEADER : 'A2A-Extensions']: rpc.extensions,
          }),
        },
      },
      resolve,
    )
    req.on('error', reject)
    if (pool) req.once('close', pool.release)
    // 凭证与每次请求的追踪头只写入本次报文，不交给 Agent 保存到连接选项。
    try {
      for (const [name, value] of Object.entries(auth?.headers ?? {})) req.setHeader(name, value)
      if (rpc && !('probe' in rpc)) {
        if (rpc.traceparent) req.setHeader('traceparent', rpc.traceparent)
        if (rpc.invocationLink) req.setHeader('X-Shunhua-Invocation-Link', rpc.invocationLink)
      }
    } catch (error) {
      req.destroy()
      reject(error)
      return
    }
    const connected = rpc && 'connected' in rpc ? rpc.connected : undefined
    req.once('socket', (socket) => {
      if (pool) {
        // 业务等待由调用时限控制，Agent 在归还空闲池时重新设置闲置时限。
        socket.setTimeout(0)
        if (!req.reusedSocket) socket.once('close', pool.release)
      }
      if (!connected) return
      const ready = () => {
        if (!signal.aborted && !req.destroyed) connected()
      }
      // HTTPS 要等证书校验通过。复用连接不会再次触发握手事件。
      if (req.reusedSocket) ready()
      else socket.once(secure ? 'secureConnect' : 'connect', ready)
    })
    req.end(rpc?.body)
  })
  return response
}

async function boundedBody(response: http.IncomingMessage, name: string) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > limit) throw new CardError(name + ' 超过 512 KiB')
    chunks.push(chunk)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

// 仅用于 oauth4webapi 的客户端凭证交换，端点独立放行，禁止重定向和复用。
export async function oauthTokenFetch(
  input: string,
  init: {
    method?: string
    headers?: ConstructorParameters<typeof Headers>[0]
    body?: unknown
    signal?: AbortSignal | null
  },
  tls?: TransportAuth['tls'],
): Promise<Response> {
  const url = cardAddress(input)
  const { body } = init
  if (init.method !== 'POST' || !(body instanceof URLSearchParams || typeof body === 'string'))
    throw blocked()
  const timeout = AbortSignal.timeout(8000)
  const signal = init.signal ? AbortSignal.any([timeout, init.signal]) : timeout
  const { request, options } = await pinnedRequest(url, signal, 'token', { tls })
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const headers = Object.fromEntries(new Headers(init.headers))
    const req = request(url, { ...options, agent: false, method: 'POST', headers }, resolve)
    req.on('error', reject)
    req.end(body.toString())
  })
  try {
    const status = response.statusCode ?? 0
    if (status >= 300 && status < 400) throw blocked()
    const headers = new Headers()
    for (const name of ['content-type', 'www-authenticate']) {
      const value = response.headers[name]
      if (typeof value === 'string') headers.set(name, value)
    }
    return new Response(await boundedBody(response, 'OAuth'), { status, headers })
  } finally {
    response.destroy()
  }
}

export async function download(
  url: URL,
  auth?: TransportAuth,
  body?: string,
  legacy = false,
  rest?: { method: string; path: string },
) {
  const response = await connect(
    url,
    AbortSignal.timeout(8000),
    body || rest ? { body, auth, legacy, rest } : { card: true, auth },
  )
  try {
    const stage = body || rest ? '扩展卡片' : '初始卡片'
    if (response.statusCode === 401)
      throw new CardError(
        stage + (auth ? '认证失败，请检查上游凭证' : '需要认证，请配置上游凭证'),
        'AUTH',
      )
    if (response.statusCode === 403)
      throw new CardError(stage + '访问被拒绝，请检查上游权限', 'UPSTREAM_DENIED')
    if (response.statusCode !== 200)
      throw new CardError('获取 Agent Card 失败，请检查地址和访问权限', 'HTTP')
    return await boundedBody(response, 'Agent Card')
  } finally {
    response.destroy()
  }
}
