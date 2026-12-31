import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { once } from 'node:events'
import type { Socket } from 'node:net'
import * as grpc from '@grpc/grpc-js'
import * as sdk from '@a2a-js/sdk'
import { A2AService } from '@a2a-js/sdk/server/grpc'
import { toJsonRpcError } from '@a2a-js/sdk/errors'
import { fromGrpcError, buildGrpcErrorMetadata, grpcStatusFor } from '@a2a-js/sdk/errors/grpc'
import { CardError, grpcAddress, waiting } from './download.js'
import { tlsScope } from './http-pool.js'

import {
  protocolError,
  badResponse,
  RpcError,
  type Channel,
  type PoolScope,
  type TransportAuth,
} from './transport.js'

type Codec<T> = { fromJSON(json: unknown): T; toJSON(value: T): unknown }

// 网关内部使用 A2A JSON 对象，二进制字段、枚举、oneof 和服务路径由官方 SDK 处理。
function definition<I, O>(
  wire: grpc.MethodDefinition<I, O>,
  input: Codec<I>,
  output: Codec<O>,
): grpc.MethodDefinition<unknown, unknown> {
  return {
    ...wire,
    requestSerialize: (value) => wire.requestSerialize(input.fromJSON(value)),
    requestDeserialize: (bytes) => input.toJSON(wire.requestDeserialize(bytes)),
    responseSerialize: (value) => wire.responseSerialize(output.fromJSON(value)),
    responseDeserialize: (bytes) => output.toJSON(wire.responseDeserialize(bytes)),
  }
}
const methods: grpc.ServiceDefinition = {
  SendMessage: definition(A2AService.sendMessage, sdk.SendMessageRequest, sdk.SendMessageResponse),
  SendStreamingMessage: definition(
    A2AService.sendStreamingMessage,
    sdk.SendMessageRequest,
    sdk.StreamResponse,
  ),
  GetTask: definition(A2AService.getTask, sdk.GetTaskRequest, sdk.Task),
  CancelTask: definition(A2AService.cancelTask, sdk.CancelTaskRequest, sdk.Task),
  ListTasks: definition(A2AService.listTasks, sdk.ListTasksRequest, sdk.ListTasksResponse),
  SubscribeToTask: definition(
    A2AService.subscribeToTask,
    sdk.SubscribeToTaskRequest,
    sdk.StreamResponse,
  ),
  GetExtendedAgentCard: definition(
    A2AService.getExtendedAgentCard,
    sdk.GetExtendedAgentCardRequest,
    sdk.AgentCard,
  ),
}

function openClient(url: URL, address: string, limit: number, tls?: TransportAuth['tls']) {
  const secure = url.protocol === 'https:'
  const credentials = tls
    ? grpc.credentials.createSsl(
        tls.ca ? Buffer.from(tls.ca) : undefined,
        Buffer.from(tls.key),
        Buffer.from(tls.cert),
      )
    : secure
      ? grpc.credentials.createSsl()
      : grpc.credentials.createInsecure()
  return new grpc.Client(address, credentials, {
    'grpc.default_authority': url.host,
    ...(secure && { 'grpc.ssl_target_name_override': url.hostname }),
    'grpc.enable_http_proxy': 0,
    'grpc.use_local_subchannel_pool': 1,
    'grpc.enable_retries': 0,
    'grpc.max_receive_message_length': limit,
  })
}

// grpc-js 在 TLS 或 HTTP/2 SETTINGS 握手中关闭 Client 会留下未就绪的套接字。
// 每个通道只拨一个已核准的 IP，按本次拨号的异步上下文回收，避免影响并发请求。
const clientSockets = channel('net.client.socket')
const dialing = new AsyncLocalStorage<symbol>()
const pending = new Map<symbol, Socket | undefined>()
function capture(event: unknown) {
  const id = dialing.getStore()
  if (id && pending.has(id)) pending.set(id, (event as { socket: Socket }).socket)
}

async function ready(client: grpc.Client, signal: AbortSignal) {
  const id = Symbol()
  if (!pending.size) clientSockets.subscribe(capture)
  pending.set(id, undefined)
  try {
    await dialing.run(id, waitForConnection, client, signal)
  } catch (error) {
    pending.get(id)?.destroy()
    throw error
  } finally {
    pending.delete(id)
    if (!pending.size) clientSockets.unsubscribe(capture)
  }
}

// 与普通 RPC 一样，首次连接失败立即返回，不等待自动重连。
async function waitForConnection(client: grpc.Client, signal: AbortSignal) {
  const channel = client.getChannel()
  const { READY, TRANSIENT_FAILURE, SHUTDOWN } = grpc.connectivityState
  for (;;) {
    signal.throwIfAborted()
    const state = channel.getConnectivityState(true)
    if (state === READY) return
    if (state === TRANSIENT_FAILURE || state === SHUTDOWN)
      throw new CardError('无法连接到 gRPC 服务', 'CONNECTION')
    await waiting(
      signal,
      new Promise<void>((resolve, reject) => {
        channel.watchConnectivityState(state, Infinity, (err) => (err ? reject(err) : resolve()))
      }),
    )
  }
}

const connections = new Map<string, Connection>()
const maxConnections = 128

// 每个目标版本和已核准的地址共享一条 HTTP/2 通道。握手与各 RPC 分别中止，
// 只有最后一个等待者退出才取消拨号。调用凭证与追踪头仅存在于单次 RPC 中。
class Connection {
  private users = 0
  private idle?: NodeJS.Timeout
  private readonly dial = new AbortController()
  private opening?: Promise<void>

  constructor(
    readonly client: grpc.Client,
    private key: string,
    private idleMs: number,
  ) {
    this.opening = ready(client, this.dial.signal).then(() => {
      this.opening = undefined
      if (this.key && this.connected)
        client
          .getChannel()
          .watchConnectivityState(grpc.connectivityState.READY, Infinity, () => this.retire())
    })
  }

  get connected() {
    return this.client.getChannel().getConnectivityState(false) === grpc.connectivityState.READY
  }

  get available() {
    return !!this.opening || this.connected
  }

  async acquire(signal: AbortSignal) {
    clearTimeout(this.idle)
    this.users++
    try {
      if (this.opening) await waiting(signal, this.opening)
      signal.throwIfAborted()
      if (!this.connected) throw new CardError('无法连接到 gRPC 服务', 'CONNECTION')
      return this
    } catch (error) {
      // 拨号已超时，后来的请求不能继续延长一次卡住的握手。
      if (this.opening && signal.reason?.name === 'TimeoutError') this.retire()
      this.release()
      throw error
    }
  }

  release() {
    if (--this.users) return
    if (this.key && this.connected) this.idle = setTimeout(() => this.retire(), this.idleMs).unref()
    else this.close()
  }

  retire() {
    if (!this.key) return
    connections.delete(this.key)
    this.key = ''
    if (!this.users) this.close()
  }

  shutdown() {
    this.dial.abort()
    this.retire()
  }

  private close() {
    clearTimeout(this.idle)
    if (this.key) connections.delete(this.key)
    this.key = ''
    this.dial.abort()
    this.client.close()
  }
}

async function connection(
  url: URL,
  signal: AbortSignal,
  tls?: TransportAuth['tls'],
  pool?: PoolScope,
  limit = 16 * 1024 * 1024,
) {
  signal.throwIfAborted()
  if (tls && url.protocol !== 'https:') throw new CardError('双向 TLS 需要 HTTPS 地址', 'POLICY')
  const address = await waiting(signal, grpcAddress(url))
  signal.throwIfAborted()
  const key =
    pool && pool.idleMs > 0
      ? JSON.stringify([pool.key, pool.idleMs, url.href, address, tlsScope(tls)])
      : ''
  const existing = connections.get(key)
  if (existing?.available) return existing.acquire(signal)
  existing?.retire()
  // 缓存满时让本次 RPC 独享连接，避免驱逐正在使用的通道。
  const retain = key && connections.size < maxConnections
  const entry = new Connection(
    openClient(url, address, limit, tls),
    retain ? key : '',
    pool?.idleMs ?? 0,
  )
  if (retain) connections.set(key, entry)
  return entry.acquire(signal)
}

export function closeGrpcConnections() {
  for (const entry of connections.values()) entry.shutdown()
}

export async function checkGrpc(url: URL, auth?: TransportAuth) {
  const entry = await connection(url, AbortSignal.timeout(8000), auth?.tls)
  entry.release()
}

type Options = {
  pool?: PoolScope
  connected?: () => void
  traceparent?: string
  auth?: TransportAuth
  invocationLink?: string
  extensions?: string
  activate?: (value: string) => void
  signal: AbortSignal
}

function watch(call: grpc.ClientUnaryCall, options: Options) {
  const abort = () => call.cancel()
  options.signal.addEventListener('abort', abort, { once: true })
  call.once('status', () => options.signal.removeEventListener('abort', abort))
  call.once('metadata', (metadata: grpc.Metadata) => {
    if (options.signal.aborted) return
    const values = metadata.get('a2a-extensions')
    if (values.length) options.activate?.(values.join(','))
  })
}

export async function* grpcResults(url: URL, method: string, params: unknown, options: Options) {
  const spec = methods[method]
  const path = url.pathname.replace(/\/$/, '') + spec.path
  const headers = new grpc.Metadata()
  headers.set('a2a-version', sdk.A2A_PROTOCOL_VERSION)
  if (options.traceparent && method !== 'GetExtendedAgentCard')
    headers.set('traceparent', options.traceparent)
  if (
    options.auth?.query ||
    Object.keys(options.auth?.headers ?? {}).some((name) => name.toLowerCase() === 'cookie')
  )
    throw new CardError('gRPC 需要通过元数据传递认证信息', 'POLICY')
  for (const [name, value] of Object.entries(options.auth?.headers ?? {}))
    headers.set(name.toLowerCase(), value)
  if (options.invocationLink) headers.set('x-shunhua-invocation-link', options.invocationLink)
  if (options.extensions) headers.set('a2a-extensions', options.extensions)
  const card = method === 'GetExtendedAgentCard'
  const entry = await connection(
    url,
    options.signal,
    options.auth?.tls,
    card ? undefined : options.pool,
    card ? 512 * 1024 : undefined,
  )
  const { client } = entry
  try {
    options.signal.throwIfAborted()
    options.connected?.()
    options.signal.throwIfAborted()
    if (spec.responseStream) {
      const call = client.makeServerStreamRequest(
        path,
        spec.requestSerialize,
        spec.responseDeserialize,
        params,
        headers,
      )
      watch(call, options)
      try {
        for await (const data of call) yield data
      } finally {
        call.cancel()
      }
    } else {
      yield await new Promise<unknown>((resolve, reject) => {
        const call = client.makeUnaryRequest(
          path,
          spec.requestSerialize,
          spec.responseDeserialize,
          params,
          headers,
          (error, result) => (error ? reject(error) : resolve(result)),
        )
        watch(call, options)
      })
    }
  } catch (error) {
    const err = error as grpc.ServiceError
    if (err.code === grpc.status.PERMISSION_DENIED)
      throw new CardError('上游 gRPC 访问被拒绝', 'UPSTREAM_DENIED')
    if (err.code === grpc.status.UNAUTHENTICATED) throw new CardError('上游 gRPC 认证失败', 'AUTH')
    if (err.code === grpc.status.UNAVAILABLE)
      throw new CardError('无法连接到 gRPC 服务', 'CONNECTION')
    if (err.code === grpc.status.DEADLINE_EXCEEDED)
      throw new DOMException('Timeout', 'TimeoutError')
    if (err.metadata)
      throw new RpcError(toJsonRpcError(fromGrpcError(err, method)).code, 'Upstream error')
    throw error
  } finally {
    entry.release()
  }
}

export async function grpcResult(...args: Parameters<typeof grpcResults>) {
  for await (const result of grpcResults(...args)) return result
  throw badResponse()
}

type Dispatch = (
  authorization: string | undefined,
  tenant: string,
  raw: object,
  channel: Channel,
) => Promise<void>

type Incoming = grpc.ServerUnaryCall<unknown, unknown> | grpc.ServerWritableStream<unknown, unknown>
const transportStatus = {
  429: grpc.status.RESOURCE_EXHAUSTED,
  503: grpc.status.UNAVAILABLE,
  504: grpc.status.DEADLINE_EXCEEDED,
}

function handler(method: string, dispatch: Dispatch) {
  return (call: Incoming, callback?: grpc.sendUnaryData<unknown>) => {
    const disconnected = new AbortController()
    call.once('cancelled', () => disconnected.abort())
    const header = (name: string) => {
      const values = call.metadata.get(name)
      return values.length === 1 && typeof values[0] === 'string' ? values[0] : undefined
    }
    const fail = (error: Partial<grpc.StatusObject>) => {
      if (methods[method].responseStream) call.emit('error', error)
      else callback?.(error)
    }
    const { tenant = '', ...params } = call.request as { tenant?: string }
    const raw = { jsonrpc: '2.0', id: randomUUID(), method, params }
    // HTTP/2 可能把重复的同名元数据合并成一个逗号分隔的值。
    const traceparent = header('traceparent')
    let started = false
    dispatch(header('authorization'), tenant, raw, {
      binding: 'GRPC',
      traceparent: traceparent?.includes(',') ? undefined : traceparent,
      parentLink: header('x-shunhua-parent-link'),
      version: header('a2a-version'),
      extensions: call.metadata.get('a2a-extensions').join(','),
      disconnected: disconnected.signal,
      activate(value) {
        if (started) return
        const metadata = new grpc.Metadata()
        metadata.set('a2a-extensions', value)
        call.sendMetadata(metadata)
        started = true
      },
      async write(reply, signal) {
        started = true
        if (!('write' in call)) throw badResponse()
        if (!call.write(reply.result)) await once(call, 'drain', { signal })
      },
      finish(reply, status) {
        if (reply?.error) {
          // SDK 为 A2A 错误编码的 google.rpc.Status 不能覆盖传输层的拒绝原因。
          if (status) return fail({ code: transportStatus[status], details: reply.error.message })
          const error = protocolError(reply.error)
          fail({
            code: grpcStatusFor(error),
            details: error.message,
            metadata: buildGrpcErrorMetadata(grpc.Metadata, error),
          })
        } else if (methods[method].responseStream && 'write' in call) call.end()
        else callback?.(null, reply?.result)
      },
    }).catch((error) => {
      const status = error?.getStatus?.()
      const code =
        status === 401
          ? grpc.status.UNAUTHENTICATED
          : status === 403
            ? grpc.status.PERMISSION_DENIED
            : status === 404
              ? grpc.status.NOT_FOUND
              : grpc.status.INTERNAL
      fail({ code, details: grpc.status[code] })
    })
  }
}

export async function grpcServer(host: string, port: number, limit: number, dispatch: Dispatch) {
  const server = new grpc.Server({ 'grpc.max_receive_message_length': limit })
  server.addService(
    methods,
    Object.fromEntries(Object.keys(methods).map((method) => [method, handler(method, dispatch)])),
  )
  await new Promise<void>((resolve, reject) =>
    server.bindAsync(host + ':' + port, grpc.ServerCredentials.createInsecure(), (err) =>
      err ? reject(err) : resolve(),
    ),
  )
  return () => server.forceShutdown()
}
