import { Readable } from 'node:stream'
import {
  badResponse,
  codes,
  connect,
  decodeReply,
  formatSSEEvent,
  grpcResult,
  grpcResults,
  readRest,
  restRequest,
  legacyClient,
  legacyVersion,
  LEGACY_HTTP_EXTENSION_HEADER,
  parseSseStream,
  type negotiateExtensions,
  SSE_HEADERS,
  RpcError,
  type Call,
  type Channel,
  type Card,
  type PoolScope,
  containsCredential,
  type TransportAuth,
} from '@shunhua/a2a'
import { classify, GatewayError, httpFailure } from './diagnostics.js'
import type { TunnelWire, WireResponse } from './tunnel-wire.js'
import type { Deadline } from './traffic.js'

// 选定的接口适用于整个请求及所有分页。所有上游共用凭证检查和响应校验。
export function upstreamClient({
  pool,
  tunnel,
  negotiation,
  endpoint,
  url,
  auth,
  traceparent,
  invocationLink,
  channel,
  deadline,
  method,
  id,
  call,
}: {
  pool: PoolScope
  tunnel?: () => Promise<TunnelWire>
  negotiation: ReturnType<typeof negotiateExtensions>
  endpoint: Card['supportedInterfaces'][number]
  url: URL
  auth?: TransportAuth
  traceparent: string
  invocationLink?: string
  channel: Channel
  deadline: Deadline
  method: string
  id: number | string
  call: Call
}) {
  if (
    tunnel &&
    (endpoint.protocolVersion !== '1.0' || endpoint.protocolBinding !== 'JSONRPC' || auth)
  )
    throw new GatewayError('POLICY')
  const legacy = legacyVersion(endpoint.protocolVersion)
  const rest = endpoint.protocolBinding === 'HTTP+JSON'
  const grpc = endpoint.protocolBinding === 'GRPC'
  const { extensions } = negotiation
  const activate = (value: string) => {
    const active = negotiation.activated(value)
    if (active && !containsCredential(active, auth)) channel.activate(active)
  }
  const { signal, connected } = deadline
  const options = {
    pool,
    signal,
    connected,
    auth,
    extensions,
    activate,
    invocationLink,
    traceparent,
  }
  const send = async (body: string, params = call.params, wireId = id) => {
    const route = rest ? restRequest(method, params) : undefined
    const upstream: WireResponse = tunnel
      ? await (
          await tunnel()
        ).request(
          {
            method: 'POST',
            path: '/rpc',
            body,
            connected,
            stream: call.stream,
            traceparent,
            invocationLink,
            extensions,
          },
          signal,
        )
      : await connect(url, signal, {
          pool,
          connected,
          rest: route,
          body: route ? route.body : body,
          legacy,
          stream: call.stream,
          auth,
          traceparent,
          invocationLink,
          extensions,
        })
    const mime = upstream.headers['content-type']?.split(';')[0].trim().toLowerCase()
    const status = upstream.statusCode ?? 0
    if (
      status >= 400 &&
      ![401, 403, 408, 504].includes(status) &&
      (mime === 'application/json' || mime === 'application/a2a+json')
    ) {
      const data = await content(upstream)
      if (rest) readRest(data, status)
      else {
        // 非 2xx 仍可能携带 SDK 可识别的错误。成功结果不能覆盖 HTTP 失败。
        try {
          decode(data, wireId)
        } catch (error) {
          if (error instanceof GatewayError) throw error
        }
      }
      throw new GatewayError(httpFailure(status))
    }
    if (
      upstream.statusCode !== 200 ||
      !(
        mime === 'application/json' ||
        mime === 'application/a2a+json' ||
        (call.stream && mime === 'text/event-stream')
      )
    ) {
      upstream.destroy()
      if (upstream.statusCode !== 200) throw new GatewayError(httpFailure(upstream.statusCode))
      throw badResponse()
    }
    const active =
      upstream.headers[legacy ? LEGACY_HTTP_EXTENSION_HEADER.toLowerCase() : 'a2a-extensions']
    if (typeof active === 'string') activate(active)
    return { upstream, stream: mime === 'text/event-stream' }
  }
  const wrap = (result: unknown) => decode(JSON.stringify({ jsonrpc: '2.0', id, result }), id)
  const decode = (data: string, wireId: string | number) => {
    const reply = decodeReply(data, wireId, auth)
    if (reply.error) {
      const code = reply.error.code
      const reason =
        code === codes.INVALID_AGENT_RESPONSE
          ? 'PROTOCOL'
          : code === codes.INTERNAL_ERROR || code === codes.PARSE_ERROR
            ? 'UPSTREAM'
            : 'REQUEST'
      throw new GatewayError(reason, code)
    }
    return reply
  }
  const content = async (upstream: WireResponse) => {
    let length = 0
    const chunks: Buffer[] = []
    for await (const chunk of upstream) {
      length += chunk.length
      if (length > 16 * 1024 * 1024) throw badResponse()
      chunks.push(chunk)
    }
    upstream.verifyEnd?.()
    return Buffer.concat(chunks).toString('utf8')
  }
  const read = async (upstream: WireResponse, wireId: string | number) => {
    const data = await content(upstream)
    return rest ? wrap(readRest(data, 200)) : decode(data, wireId)
  }
  const packets = async function* (upstream: WireResponse, wireId: string | number) {
    try {
      const response = new Response(Readable.toWeb(upstream) as ReadableStream<Uint8Array>)
      for await (const packet of parseSseStream(response))
        yield rest
          ? wrap(readRest(packet.data, packet.type === 'error' ? 500 : 200))
          : decode(packet.data, wireId)
      upstream.verifyEnd?.()
    } finally {
      upstream.destroy()
    }
  }
  const adapter = legacy
    ? legacyClient(url.href, async (body, wireId) => {
        const { upstream, stream } = await send(body, call.params, wireId)
        if (!stream) return Response.json(await read(upstream, wireId))
        // 在 SDK 转换前逐帧校验上游 ID、错误和凭证，保留背压。
        const frames = async function* () {
          for await (const reply of packets(upstream, wireId))
            yield Buffer.from(formatSSEEvent(reply))
        }
        return new Response(Readable.toWeb(Readable.from(frames())) as ReadableStream<Uint8Array>, {
          headers: SSE_HEADERS,
        })
      })
    : null
  const body = (params = call.params) => JSON.stringify({ jsonrpc: '2.0', method, id, params })
  const unary = async (params = call.params) => {
    if (grpc) return wrap(await grpcResult(url, method, params, options))
    if (adapter) return { jsonrpc: '2.0', id, result: await adapter.invoke(method, params) }
    return read((await send(body(params), params)).upstream, id)
  }
  const streamResults = async function* () {
    if (grpc) {
      for await (const result of grpcResults(url, method, call.params, options)) yield wrap(result)
      return
    }
    if (adapter) {
      for await (const result of adapter.stream(method, call.params))
        yield { jsonrpc: '2.0', id, result }
      return
    }
    const { upstream, stream } = await send(body())
    if (!stream) {
      await read(upstream, id)
      throw badResponse()
    }
    yield* packets(upstream, id)
  }
  const transportError = (error: unknown) => {
    // 下游断开或整次调用耗尽总时限时，不将本地等待计入上游连续故障。
    if (signal.aborted && (!deadline.failure || deadline.failure === 'TIMEOUT'))
      return signal.reason
    if (deadline.failure) return new GatewayError(deadline.failure)
    if (error instanceof RpcError) return error
    return new GatewayError(classify(error))
  }
  return {
    async invoke(params = call.params) {
      deadline.connecting()
      const reply = await unary(params).catch((error) => {
        throw transportError(error)
      })
      deadline.received()
      signal.throwIfAborted()
      return reply
    },
    async *results() {
      deadline.connecting()
      try {
        for await (const reply of streamResults()) {
          deadline.received()
          signal.throwIfAborted()
          yield reply
          deadline.waiting()
        }
      } catch (error) {
        throw transportError(error)
      }
    },
  }
}
