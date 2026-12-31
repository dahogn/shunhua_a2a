import { locale, LocalizedError, type Message } from '../i18n'
import { QueryClient, type QueryFunctionContext, type QueryKey } from '@tanstack/react-query'
import type { Workspace } from '@shunhua/contracts'
import {
  englishMessages,
  isPlatformMessage,
  transferRequired,
  type PlatformMessage,
} from '@shunhua/contracts/messages'

export const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

// 撤权后先清空受限内容，再按当前权限加载。服务目录正常更新，保留管理抽屉和画布视角。
export function refreshAccess(viewer: string, space: string) {
  const path = 'spaces/' + space + '/'
  const catalog = ([kind, owner, id]: QueryKey) =>
    kind === 'agent'
      ? String(owner).startsWith(path)
      : (kind === 'catalog' || kind === 'registry') && owner === viewer && id === space
  void client.resetQueries({
    predicate: ({ queryKey, state }) => {
      // 重连期间收到权限更新时，不能继续展示上一次的目录或服务详情。
      if (state.error instanceof RefreshDelayed && catalog(queryKey)) return true
      const [kind, owner, id] = queryKey
      if (kind === 'playground' || kind === 'changes') return String(owner).startsWith(path)
      if (owner !== viewer) return false
      if (kind === 'records') return String(id).startsWith(path)
      return (
        id === space &&
        ['invocation', 'activity', 'canvas-days', 'conversations', 'space-summary'].includes(
          String(kind),
        )
      )
    },
  })
  void client.invalidateQueries({ predicate: ({ queryKey }) => catalog(queryKey) })
}

const authErrors: Record<string, Message> = {
  INVALID_EMAIL_OR_PASSWORD: '邮箱或密码错误',
  INVALID_EMAIL: '邮箱格式不正确',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: '该邮箱已注册，请直接登录',
  USER_ALREADY_EXISTS: '该邮箱已注册，请直接登录',
  PASSWORD_TOO_SHORT: '密码至少需要 8 个字符',
  PASSWORD_TOO_LONG: '密码最多可用 128 个字符',
  INVALID_PASSWORD: '当前密码错误',
  EMAIL_NOT_VERIFIED: '请先验证邮箱，再登录账号',
  EMAIL_ALREADY_VERIFIED: '邮箱已验证',
  INVALID_TOKEN: '链接无效或已过期，请重新申请',
}

class SessionExpired extends Error {}
class TemporaryReadFailure extends LocalizedError {}
export class RefreshDelayed extends LocalizedError {}

// 只保留同一查询上一次成功读取的内容。首次加载失败、明确拒绝或重置后必须重新读到有效数据。
export function pollSnapshot<T>(read: (context: QueryFunctionContext) => Promise<T>) {
  return async (context: QueryFunctionContext) => {
    try {
      return await read(context)
    } catch (error) {
      const state = context.client.getQueryState(context.queryKey)
      if (
        (error instanceof TemporaryReadFailure || error instanceof TypeError) &&
        state?.data &&
        (state.error instanceof RefreshDelayed || (!state.error && !state.isInvalidated))
      )
        throw new RefreshDelayed('刷新失败，正在重连…')
      throw error
    }
  }
}

const errorKeys = new Map<string, PlatformMessage>(
  (Object.keys(englishMessages) as PlatformMessage[]).map((key) => [englishMessages[key], key]),
)

type RequestOptions = {
  signal?: AbortSignal
  headers?: Record<string, string>
  viewer?: string
}

export async function request(
  path: string,
  method: string,
  body?: unknown,
  options?: RequestOptions,
) {
  const response = await fetch('/api/' + path, {
    method,
    headers: {
      'X-Shunhua': 'web',
      'Accept-Language': locale(),
      ...(options?.viewer ? { 'X-Shunhua-Viewer': options.viewer } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...options?.headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: options?.signal,
    redirect: 'error',
  })
  if (response.status === 304 && method === 'GET' && options?.headers?.['If-None-Match'])
    return response
  if (!response.ok) {
    // 网关可能在首帧前返回 HTTP 错误。交给同一套 JSON-RPC 解析器，保留会话与调用编号。
    const gateway =
      path.endsWith('/playground') &&
      [429, 503, 504].includes(response.status) &&
      typeof body === 'object' &&
      body !== null &&
      'id' in body &&
      typeof body.id === 'string'
    const data = await (gateway ? response.clone() : response).json().catch(() => null)
    options?.signal?.throwIfAborted()
    if (
      gateway &&
      data?.jsonrpc === '2.0' &&
      data.id === body.id &&
      Number.isInteger(data.error?.code) &&
      isPlatformMessage(data.error.message)
    )
      return response
    if (response.status === 401 && !path.startsWith('auth/')) {
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' })
      if (path !== 'me') client.setQueryData(['me'], null)
      throw new SessionExpired()
    }
    if (response.status === 403 && path !== 'me' && (options?.viewer || !path.startsWith('auth/')))
      void client.invalidateQueries({ queryKey: ['me'] })
    if (data?.code === 'UNSUPPORTED_INTERFACES') {
      const interfaces = await import('@shunhua/contracts/interfaces').catch(() => null)
      options?.signal?.throwIfAborted()
      if (interfaces) {
        const { interfaceVersions, incompatibleInterfaces } = interfaces
        const offered = interfaceVersions.safeParse(data.offered)
        if (offered.success)
          throw new LocalizedError(() => incompatibleInterfaces(offered.data, locale() === 'en'))
      }
    }
    if (
      data?.code === 'TRANSFER_REQUIRED' &&
      Number.isSafeInteger(data.owners) &&
      Number.isSafeInteger(data.agents)
    ) {
      throw new LocalizedError(() => transferRequired(data.owners, data.agents, locale() === 'en'))
    }
    const auth = Object.hasOwn(authErrors, data?.code) ? authErrors[data.code] : undefined
    const key = isPlatformMessage(data?.message) ? data.message : errorKeys.get(data?.message)
    const Failure =
      method === 'GET' && response.status >= 500 ? TemporaryReadFailure : LocalizedError
    throw new Failure(
      auth ??
        key ??
        (response.status === 429
          ? '操作频繁，请稍后重试'
          : response.status === 403
            ? '没有操作权限'
            : response.status === 413
              ? '消息过长，请缩短后重试'
              : '请求失败，请稍后重试'),
    )
  }
  return response
}

export async function api<T = void>(
  path: string,
  method = 'GET',
  body?: unknown,
  options?: RequestOptions,
): Promise<T> {
  const response = await request(path, method, body, options)
  const data = await response.json().catch((error) => {
    if (method === 'GET' && error instanceof TypeError) throw error
    return null
  })
  if (!data && method === 'GET') throw new LocalizedError('无法连接服务')
  return data
}

export const getWorkspace = () =>
  api<Workspace>('me').catch((error) => {
    if (error instanceof SessionExpired) return null
    throw error
  })
