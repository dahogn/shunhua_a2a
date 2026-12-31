import {
  CancelTaskRequest,
  GetTaskRequest,
  Message,
  SendMessageRequest,
  StreamResponse,
  SubscribeToTaskRequest,
  Task,
} from '@a2a-js/sdk'
import { LegacyJsonRpcTransport } from '@a2a-js/sdk/compat/v0_3/client'
import { legacyPushNotificationToV1StreamResponse } from '@a2a-js/sdk/compat/v0_3'
import { badResponse } from './transport.js'

// 同一地址同时声明两个版本时，部分服务对 SendMessage 返回 0.3 裸消息或任务。
// 这与 SDK 的独立事件解码入口同构。只转换本次结果，禁止重发请求。
export function mixedSendResult(result: unknown) {
  if (
    !result ||
    typeof result !== 'object' ||
    !('kind' in result) ||
    (result.kind !== 'message' && result.kind !== 'task') ||
    'message' in result ||
    'task' in result
  )
    return result
  return StreamResponse.toJSON(legacyPushNotificationToV1StreamResponse(result))
}

// SDK 负责 0.3 报文、消息和任务转换。连接、授权、响应校验由网关提供。
export function legacyClient(
  endpoint: string,
  exchange: (body: string, id: number) => Promise<Response>,
) {
  const transport = new LegacyJsonRpcTransport({
    endpoint,
    fetchImpl: async (_, init) => {
      if (typeof init?.body !== 'string') throw badResponse()
      return exchange(init.body, JSON.parse(init.body).id)
    },
  })
  return {
    async invoke(method: string, params: unknown) {
      switch (method) {
        case 'SendMessage': {
          const value = await transport.sendMessage(SendMessageRequest.fromJSON(params))
          return 'messageId' in value
            ? { message: Message.toJSON(value) }
            : { task: Task.toJSON(value) }
        }
        case 'GetTask':
          return Task.toJSON(await transport.getTask(GetTaskRequest.fromJSON(params)))
        case 'CancelTask':
          return Task.toJSON(await transport.cancelTask(CancelTaskRequest.fromJSON(params)))
        default:
          throw badResponse()
      }
    },
    async *stream(method: string, params: unknown) {
      const events =
        method === 'SubscribeToTask'
          ? transport.resubscribeTask(SubscribeToTaskRequest.fromJSON(params))
          : transport.sendMessageStream(SendMessageRequest.fromJSON(params))
      for await (const event of events) yield StreamResponse.toJSON(event)
    },
  }
}
