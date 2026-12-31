import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import express from 'express'
import {
  AgentCard,
  Message,
  Role,
  Task,
  TaskArtifactUpdateEvent,
  TaskStatusUpdateEvent,
} from '@a2a-js/sdk'
import { ContentTypeNotSupportedError } from '@a2a-js/sdk/errors'
import {
  DefaultRequestHandler,
  InMemoryTaskStore,
  STATE_HEADERS_KEY,
  type RequestHeaders,
} from '@a2a-js/sdk/server'
import { jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express'

const defaultPort = 5214
export const origin = 'http://127.0.0.1:' + defaultPort
export const extension = 'https://example.org/echo/v1'
export const diagnostic = 'internal.fixture.invalid'

class Handler extends DefaultRequestHandler {
  override async sendMessage(...args: Parameters<DefaultRequestHandler['sendMessage']>) {
    if (args[0].message?.parts[0]?.mediaType === 'text/unsupported')
      throw new ContentTypeNotSupportedError({
        message: diagnostic,
        metadata: { host: diagnostic },
      })
    return super.sendMessage(...args)
  }
}

// 独立的官方 SDK Server。只在 HTTP 边界记录实际收到的业务报文。
export async function protocolAgent(
  port = defaultPort,
  beforeArtifacts?: () => Promise<void> | undefined,
  options: {
    anonymous?: boolean
    name?: string
    streamText?: string
    streamChunks?: string[]
    followUp?: boolean
    reply?: (message: Message, headers: RequestHeaders) => Promise<Message['parts']>
  } = {},
) {
  const { anonymous, reply } = options
  const token = randomUUID()
  const rpc = 'http://127.0.0.1:' + port + '/rpc'
  const card = AgentCard.fromJSON({
    name: options.name ?? '协议对照',
    description: '回送消息和有序分片',
    version: '1.0.0',
    supportedInterfaces: [{ url: rpc, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }],
    capabilities: { streaming: true, extensions: [{ uri: extension, description: '回显' }] },
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['text/plain', 'application/json'],
    skills: [{ id: 'echo', name: '回显', description: '回显输入', tags: ['test'] }],
    ...(anonymous
      ? {}
      : {
          securitySchemes: { Bearer: { httpAuthSecurityScheme: { scheme: 'bearer' } } },
          securityRequirements: [{ schemes: { Bearer: { list: [] } } }],
        }),
  })
  const received: { method: string; params: unknown; version?: string; accept?: string }[] = []
  const waiting = new Map<string, string>()
  const requestHandler = new Handler(card, new InMemoryTaskStore(), {
    async execute({ userMessage, taskId, contextId, context, task }, bus) {
      if (context.requestedExtensions?.includes(extension)) context.addActivatedExtension(extension)
      const first = userMessage.parts[0]?.content
      const stream =
        userMessage.messageId === 'stream' ||
        (first?.$case === 'text' && first.value === options.streamText)
      const turn =
        options.followUp &&
        first?.$case === 'text' &&
        (task ? first.value === 'answer' : first.value === 'start')
      if (!stream && !turn) {
        bus.publish({
          kind: 'message',
          data: {
            ...Message.fromJSON({}),
            parts: reply
              ? await reply(userMessage, context.state.get(STATE_HEADERS_KEY) as RequestHeaders)
              : userMessage.parts,
            extensions: userMessage.extensions,
            metadata: userMessage.metadata,
            role: Role.ROLE_AGENT,
            messageId: 'reply',
            contextId,
          },
        })
      } else {
        bus.publish({
          kind: 'task',
          data: Task.fromJSON({ id: taskId, contextId, status: { state: 'TASK_STATE_WORKING' } }),
        })
        if (turn && !task) waiting.set(taskId, contextId)
        else waiting.delete(taskId)
        if (stream) {
          await beforeArtifacts?.()
          const chunks = options.streamChunks ?? ['舜', '华']
          for (const [i, text] of chunks.entries())
            bus.publish({
              kind: 'artifactUpdate',
              data: TaskArtifactUpdateEvent.fromJSON({
                taskId,
                contextId,
                append: i > 0,
                lastChunk: i === chunks.length - 1,
                artifact: { artifactId: 'output', parts: [{ text }] },
              }),
            })
        }
        bus.publish({
          kind: 'statusUpdate',
          data: TaskStatusUpdateEvent.fromJSON({
            taskId,
            contextId,
            status: { state: turn && !task ? 'TASK_STATE_INPUT_REQUIRED' : 'TASK_STATE_COMPLETED' },
          }),
        })
      }
    },
    async cancelTask(taskId, bus) {
      const contextId = waiting.get(taskId)
      if (!contextId) throw new Error('No active task')
      waiting.delete(taskId)
      bus.publish({
        kind: 'statusUpdate',
        data: TaskStatusUpdateEvent.fromJSON({
          taskId,
          contextId,
          status: { state: 'TASK_STATE_CANCELED' },
        }),
      })
      bus.finished()
    },
  })
  const app = express()
  app.get('/.well-known/agent-card.json', (_, res) => res.json(AgentCard.toJSON(card)))
  app.options('/rpc', (_, res) => res.sendStatus(204))
  app.post('/rpc', express.json(), (req, res, next) => {
    if (
      req.headers.authorization !== (anonymous ? undefined : 'Bearer ' + token) ||
      req.headers.cookie
    )
      return res.sendStatus(401)
    const { method, params, id } = req.body
    received.push({ method, params, version: req.get('A2A-Version'), accept: req.get('Accept') })
    if (params?.message?.messageId === 'drop-after-receipt') return res.destroy()
    if (params?.message?.messageId === 'fault')
      return res.status(500).json({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: diagnostic },
      })
    next()
  })
  app.use('/rpc', jsonRpcHandler({ requestHandler, userBuilder: UserBuilder.noAuthentication }))
  const server = app.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return { token, rpc, received, server, card }
}
