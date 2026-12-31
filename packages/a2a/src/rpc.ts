import { privateGatewayValue } from './private-values.js'
import {
  A2A_PROTOCOL_VERSION,
  Extensions,
  GetExtendedAgentCardRequest,
  SendMessageRequest,
  GetTaskRequest,
  CancelTaskRequest,
  ListTasksRequest,
  SubscribeToTaskRequest,
  StreamResponse,
  Task,
  taskStateToJSON,
} from '@a2a-js/sdk'
import { A2A_ERROR_CODE as codes } from '@a2a-js/sdk/errors'
import { LEGACY_METHOD_GET_AUTHENTICATED_EXTENDED_CARD } from '@a2a-js/sdk/compat/v0_3'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import {
  legacyVersion,
  parseCard,
  publicExtensions,
  publicFields,
  selectedInterface,
  type Card,
} from './card.js'
import { cardAddress, CardError, download } from './download.js'
import { grpcResult } from './grpc.js'
import {
  restRequest,
  RpcError,
  invalid,
  badResponse,
  containsCredential,
  type TransportAuth,
} from './transport.js'

export function supportsExtended(card: Card) {
  const endpoint = selectedInterface(card)
  return (
    endpoint &&
    (legacyVersion(endpoint.protocolVersion)
      ? card.supportsAuthenticatedExtendedCard
      : card.capabilities.extendedAgentCard)
  )
}

export async function fetchExtendedCard(card: Card, approvedUrl: string, auth?: TransportAuth) {
  const endpoint = selectedInterface(card)
  if (!supportsExtended(card) || !endpoint || cardAddress(endpoint.url).href !== approvedUrl)
    throw new CardError('扩展卡片接口未经授权', 'POLICY')
  const id = randomUUID()
  const params = GetExtendedAgentCardRequest.toJSON(
    GetExtendedAgentCardRequest.fromJSON({ tenant: endpoint.tenant }),
  )
  // 保留扩展卡片原文，供接口重选、授权与内联表单检查。
  const legacy = legacyVersion(endpoint.protocolVersion)
  const body = JSON.stringify(
    legacy
      ? { jsonrpc: '2.0', id, method: LEGACY_METHOD_GET_AUTHENTICATED_EXTENDED_CARD }
      : { jsonrpc: '2.0', id, method: 'GetExtendedAgentCard', params },
  )
  try {
    if (endpoint.protocolBinding !== 'JSONRPC') {
      const url = cardAddress(approvedUrl)
      const source =
        endpoint.protocolBinding === 'GRPC'
          ? JSON.stringify(
              await grpcResult(url, 'GetExtendedAgentCard', params, {
                auth,
                signal: AbortSignal.timeout(8000),
              }),
            )
          : await download(url, auth, undefined, false, restRequest('GetExtendedAgentCard', params))
      const parsed = parseCard(source)
      if (containsCredential(JSON.stringify(parsed.card), auth))
        throw new CardError('扩展卡片包含凭证')
      return parsed
    }
    const reply = decodeReply(
      await download(cardAddress(approvedUrl), auth, body, legacy),
      id,
      auth,
    )
    if (reply.error) throw new CardError('上游拒绝获取扩展卡片，请核对权限和服务配置')
    return parseCard(JSON.stringify(reply.result))
  } catch (error) {
    if (error instanceof CardError) throw error
    if (error instanceof RpcError || error instanceof SyntaxError)
      throw new CardError('上游返回的扩展卡片响应无效')
    throw new CardError('无法连接到扩展卡片接口', 'CARD', { cause: error })
  }
}

export function service(card: Card) {
  const endpoint = selectedInterface(card)
  if (!endpoint) throw new RpcError(codes.UNSUPPORTED_OPERATION, 'Unsupported A2A interface')
  return endpoint
}
export function proxyCard(card: Card, url: string): Card {
  service(card)
  const address = new URL(url)
  const route = address.pathname.match(/^\/spaces\/([^/]+)\/agents\/([^/]+)\/$/)
  address.port = process.env.GRPC_PORT ?? '50051'
  const grpcUrl = process.env.GRPC_PUBLIC_URL
    ? cardAddress(process.env.GRPC_PUBLIC_URL).href
    : address.origin
  const securityRequirements = [{ schemes: { Bearer: { list: [] } } }]
  const fields = publicFields.parse(card)
  const extensions = publicExtensions(card)
  return {
    ...fields,
    supportedInterfaces: [
      { protocolBinding: 'JSONRPC', protocolVersion: A2A_PROTOCOL_VERSION, url },
      {
        protocolBinding: 'HTTP+JSON',
        protocolVersion: A2A_PROTOCOL_VERSION,
        url: new URL('rest', url).href,
      },
      ...(route
        ? [
            {
              protocolBinding: 'GRPC',
              protocolVersion: A2A_PROTOCOL_VERSION,
              url: grpcUrl,
              tenant: route[1] + '.' + route[2],
            },
          ]
        : []),
    ],
    capabilities: {
      streaming: card.capabilities.streaming,
      pushNotifications: false,
      extendedAgentCard: false,
      ...(extensions.length && { extensions }),
    },
    securitySchemes: { Bearer: { httpAuthSecurityScheme: { scheme: 'bearer' } } },
    securityRequirements,
    skills: fields.skills.map((skill) => ({ ...skill, securityRequirements })),
  }
}

export const envelope = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
})
type Envelope = z.infer<typeof envelope>

export function negotiateExtensions(card: Card, header: unknown, method: string) {
  if (
    header !== undefined &&
    (typeof header !== 'string' || /[^\x20-\x7e]/.test(header) || privateGatewayValue.test(header))
  )
    throw invalid()
  const requested = Extensions.parseServiceParameter(header)
  const allowed = new Set(publicExtensions(card).map(({ uri }) => uri))
  const accepted = requested.filter((uri) => allowed.has(uri))
  if (
    (method === 'SendMessage' || method === 'SendStreamingMessage') &&
    card.capabilities.extensions?.some(({ uri, required }) => required && !accepted.includes(uri))
  )
    throw new RpcError(codes.EXTENSION_SUPPORT_REQUIRED, 'Required extension missing')
  return {
    extensions: Extensions.toServiceParameter(accepted),
    activated(value: string) {
      return Extensions.toServiceParameter(
        Extensions.parseServiceParameter(value).filter((uri) => accepted.includes(uri)),
      )
    },
  }
}

export function parseRequest(input: Envelope, version: unknown, card: Card) {
  if (version !== A2A_PROTOCOL_VERSION)
    throw new RpcError(codes.VERSION_NOT_SUPPORTED, 'Version not supported')
  const { method, params = {} } = input
  const endpoint = service(card)
  const stream = method === 'SubscribeToTask' || method === 'SendStreamingMessage'
  if (stream && !card.capabilities.streaming)
    throw new RpcError(codes.UNSUPPORTED_OPERATION, 'Streaming not supported')
  if (params.tenant) throw invalid()
  const data = { ...params, tenant: endpoint.tenant }
  // 以同一份 SDK 解码结果做授权与转发，避免 proto 字段别名绕过检查。
  try {
    switch (method) {
      case 'SendMessage':
      case 'SendStreamingMessage': {
        const p = SendMessageRequest.fromJSON(data)
        const msg = p.message
        if (
          !msg?.messageId ||
          !msg.parts.length ||
          msg.parts.some((part) => !part.content) ||
          msg.role <= 0
        )
          throw invalid()
        if (p.configuration?.taskPushNotificationConfig)
          throw new RpcError(
            codes.PUSH_NOTIFICATION_NOT_SUPPORTED,
            'Push notifications not supported',
          )
        return {
          stream,
          params: SendMessageRequest.toJSON(p),
          taskId: msg.taskId,
          contextId: msg.contextId,
          references: msg.referenceTaskIds,
        }
      }
      case 'GetTask':
      case 'CancelTask':
      case 'SubscribeToTask': {
        const codec =
          method === 'GetTask'
            ? GetTaskRequest
            : method === 'CancelTask'
              ? CancelTaskRequest
              : SubscribeToTaskRequest
        const p = codec.fromJSON(data)
        if (!p.id) throw invalid()
        return { stream, params: codec.toJSON(p), taskId: p.id }
      }
      case 'ListTasks': {
        if (legacyVersion(endpoint.protocolVersion))
          throw new RpcError(codes.UNSUPPORTED_OPERATION, 'ListTasks unavailable')
        const p = ListTasksRequest.fromJSON(data)
        const size = p.pageSize ?? 50
        if (
          !Number.isInteger(size) ||
          size < 1 ||
          size > 100 ||
          p.status < 0 ||
          (p.pageToken && !/^\d{1,9}$/.test(p.pageToken))
        )
          throw invalid()
        const list = { size, offset: Number(p.pageToken) }
        return {
          stream,
          params: ListTasksRequest.toJSON({ ...p, pageToken: '', pageSize: 100 }),
          contextId: p.contextId,
          list,
        }
      }
      default:
        if (
          method.endsWith('TaskPushNotificationConfig') ||
          method === 'ListTaskPushNotificationConfigs'
        )
          throw new RpcError(
            codes.PUSH_NOTIFICATION_NOT_SUPPORTED,
            'Push notifications not supported',
          )
        if (method === 'GetExtendedAgentCard')
          throw new RpcError(codes.EXTENDED_CARD_NOT_CONFIGURED, 'Extended card not configured')
        throw new RpcError(codes.METHOD_NOT_FOUND, 'Method not found')
    }
  } catch (error) {
    if (error instanceof RpcError) throw error
    throw invalid()
  }
}

export type Call = ReturnType<typeof parseRequest>
const variants = [
  'task',
  'message',
  'statusUpdate',
  'status_update',
  'artifactUpdate',
  'artifact_update',
]

export function inspectResult(method: string, result: unknown, first = true) {
  const snapshot = method === 'GetTask' || method === 'CancelTask'
  // SDK 的 oneof 解码会选中首个字段。先排除歧义，再核验事件次序，避免按非法帧登记任务。
  if (
    !result ||
    typeof result !== 'object' ||
    (!snapshot && variants.filter((key) => Object.hasOwn(result, key)).length !== 1)
  )
    throw badResponse()
  const event = snapshot
    ? { $case: 'task' as const, value: Task.fromJSON(result) }
    : StreamResponse.fromJSON(result).payload
  if (!event) throw badResponse()
  const update = event.$case === 'statusUpdate' || event.$case === 'artifactUpdate'
  if (method === 'SubscribeToTask') {
    // SDK 的活动订阅也可刷新同一任务的快照。
    if (event.$case !== 'task' && (first || !update)) throw badResponse()
  } else if (first === update) throw badResponse()
  if (
    event.$case === 'message' &&
    (!event.value.messageId ||
      event.value.role <= 0 ||
      !event.value.parts.length ||
      event.value.parts.some((part) => !part.content))
  )
    throw badResponse()
  if (
    event.$case === 'artifactUpdate' &&
    (!event.value.artifact?.artifactId ||
      !event.value.artifact.parts.length ||
      event.value.artifact.parts.some((part) => !part.content))
  )
    throw badResponse()
  const taskId = event.$case === 'task' ? event.value.id : event.value.taskId
  const contextId = event.value.contextId
  const status = 'status' in event.value ? event.value.status : undefined
  if (event.$case !== 'message' && (!taskId || !contextId)) throw badResponse()
  if ((event.$case === 'task' || event.$case === 'statusUpdate') && (!status || status.state <= 0))
    throw badResponse()
  return {
    kind: event.$case,
    taskId,
    contextId,
    state: status ? taskStateToJSON(status.state) : undefined,
  }
}

export const page = z.object({
  tasks: z.array(z.looseObject({ id: z.string(), contextId: z.string() })).default([]),
  nextPageToken: z.string().default(''),
})

export function decodeReply(data: string, id: string | number, auth?: TransportAuth) {
  const response = JSON.parse(data)
  const payload = JSON.stringify(response)
  if (
    response.jsonrpc !== '2.0' ||
    response.id !== id ||
    privateGatewayValue.test(payload) ||
    containsCredential(payload, auth)
  )
    throw badResponse()
  if ('error' in response && 'result' in response) throw badResponse()
  if (Number.isInteger(response.error?.code) && typeof response.error.message === 'string')
    return { jsonrpc: '2.0', id, error: response.error as { code: number; message: string } }
  if (!response.result || typeof response.result !== 'object') throw badResponse()
  return { jsonrpc: '2.0', id, result: response.result as unknown }
}
