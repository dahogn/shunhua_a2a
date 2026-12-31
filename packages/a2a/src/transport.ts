import {
  A2A_ERROR_CODE as codes,
  fromJsonRpcErrorResponse,
  fromRestErrorBody,
  restStatusFor,
  toJsonRpcError,
  toRestErrorBody,
} from '@a2a-js/sdk/errors'
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
  }
}
export const invalid = () => new RpcError(codes.INVALID_PARAMS, 'Invalid params')
export const missing = () => new RpcError(codes.TASK_NOT_FOUND, 'Task not found')
export const badResponse = () =>
  new RpcError(codes.INVALID_AGENT_RESPONSE, 'Invalid agent response')

export type Reply = {
  id: string | number | null
  jsonrpc: string
  result?: unknown
  error?: { code: number; message: string }
}

export type PoolScope = { key: string; idleMs: number }

export type TransportAuth = {
  headers?: Record<string, string>
  tls?: { cert: string; key: string; ca?: string }
  query?: Record<string, string>
  secrets?: string[]
}

// JSON 字符串内的引号、换行等可能已被转义。原值和转义后的值都要检查。
export function containsCredential(value: string, auth?: TransportAuth) {
  if (
    auth?.query &&
    Object.values(auth.query).some(
      (secret) =>
        !!secret && value.includes(new URLSearchParams([['', secret]]).toString().slice(1)),
    )
  )
    return true
  return !!auth?.secrets?.some(
    (secret) =>
      !!secret && (value.includes(secret) || value.includes(JSON.stringify(secret).slice(1, -1))),
  )
}

export type Channel = {
  binding: 'JSONRPC' | 'HTTP+JSON' | 'GRPC'
  traceparent?: string
  parentLink?: string
  version: unknown
  extensions: unknown
  disconnected: AbortSignal
  activate(value: string): void
  write(reply: Reply, signal: AbortSignal): Promise<void>
  finish(reply?: Reply, status?: 429 | 503 | 504, retryAfterSeconds?: number): void
}

export function protocolError(error: NonNullable<Reply['error']>) {
  return fromJsonRpcErrorResponse({ jsonrpc: '2.0', id: 0, error })
}

export function restError(error: NonNullable<Reply['error']>, transportStatus?: number) {
  const value = protocolError(error)
  const status = transportStatus ?? restStatusFor(value)
  return { status, body: toRestErrorBody(value, status) }
}

export function readRest(data: string, status: number) {
  const body = JSON.parse(data)
  if (body?.error) {
    const error = fromRestErrorBody(body.error, { statusCode: status })
    throw new RpcError(toJsonRpcError(error).code, 'Upstream error')
  }
  return body
}

function segment(value: string) {
  if (!value || value === '.' || value === '..' || /[\\/\0]/.test(value)) throw invalid()
  return encodeURIComponent(value)
}

// 相对于已核准接口拼接固定路由。任务、租户和游标不能改变请求目标。
export function restRequest(
  operation: string,
  params: unknown,
): { method: string; path: string; body?: string } {
  const { tenant, id, ...fields } = params as Record<string, string>
  const prefix = tenant ? '/' + segment(tenant) : ''
  const get = (path: string) => {
    const query = new URLSearchParams(fields).toString()
    return { method: 'GET', path: prefix + path + (query ? '?' + query : '') }
  }
  const post = (path: string) => ({
    method: 'POST',
    path: prefix + path,
    body: JSON.stringify(fields),
  })
  switch (operation) {
    case 'SendMessage':
      return post('/message:send')
    case 'SendStreamingMessage':
      return post('/message:stream')
    case 'GetTask':
      return get('/tasks/' + segment(id))
    case 'ListTasks':
      return get('/tasks')
    case 'CancelTask':
      return post('/tasks/' + segment(id) + ':cancel')
    case 'SubscribeToTask':
      return post('/tasks/' + segment(id) + ':subscribe')
    case 'GetExtendedAgentCard':
      return get('/extendedAgentCard')
    default:
      throw invalid()
  }
}
