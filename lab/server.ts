import { randomUUID } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import express from 'express'
import {
  AgentCard,
  Message,
  Task,
  TaskArtifactUpdateEvent,
  TaskStatusUpdateEvent,
  Role as Sender,
} from '@a2a-js/sdk'
import {
  DefaultRequestHandler,
  STATE_HEADERS_KEY,
  type RequestHeaders,
  type ExecutionEventBus,
} from '@a2a-js/sdk/server'
import { jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express'
import { roles, origin, type Role } from './roles.ts'
import { content, fromRequest, type Identity, trace } from './collaboration.ts'
import { budget } from './budget.ts'
import { Journal } from './store.ts'
import { run } from './agent.ts'

const role = process.env.ROLE as Role
const { name, description, tags, port } = roles[role]
const card = AgentCard.fromJSON({
  name,
  description,
  version: '1.0.0',
  capabilities: { streaming: true },
  supportedInterfaces: [
    { url: origin(role) + '/rpc', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
  ],
  defaultInputModes: ['text/plain', 'application/json'],
  defaultOutputModes: ['text/plain'],
  skills: [{ id: role, name, description, tags }],
  securitySchemes: { Bearer: { httpAuthSecurityScheme: { scheme: 'bearer' } } },
  securityRequirements: [{ schemes: { Bearer: { list: [] } } }],
})
const db = new Journal('/tasks/lab.sqlite')
const file = '/run/identity/config'
const identity = (): Identity => JSON.parse(readFileSync(file, 'utf8'))
const active = new Map<string, { contextId: string; abort: AbortController }>()
const now = () => new Date().toISOString()
function update(
  bus: ExecutionEventBus,
  taskId: string,
  contextId: string,
  state: string,
  text?: string,
) {
  const message = text
    ? { role: 'ROLE_AGENT', taskId, contextId, messageId: randomUUID(), parts: [{ text }] }
    : undefined
  bus.publish({
    kind: 'statusUpdate',
    data: TaskStatusUpdateEvent.fromJSON({
      taskId,
      contextId,
      status: { state: 'TASK_STATE_' + state, timestamp: now(), message },
    }),
  })
}
const requestHandler = new DefaultRequestHandler(card, db, {
  async execute({ taskId, contextId, userMessage, task, context }, bus) {
    const text = content(userMessage.parts)
    const previous = db
      .recent(contextId)
      .map((t) =>
        [
          ...t.history
            .filter((m) => m.role === Sender.ROLE_USER)
            .map((m) => '用户：' + content(m.parts)),
          ...t.artifacts.map((a) => '助手：' + content(a.parts)),
          t.status?.message ? '助手：' + content(t.status.message.parts) : '',
        ].join('\n'),
      )
      .join('\n')
      .slice(-9000)
    const history = [...(task?.history ?? []).slice(-8), userMessage].map((m) => Message.toJSON(m))
    if (active.has(taskId)) throw new Error('任务执行中')
    bus.publish({
      kind: 'task',
      data: Task.fromJSON({
        id: taskId,
        contextId,
        history,
        status: { state: 'TASK_STATE_WORKING', timestamp: now() },
      }),
    })
    const status = (s: string, t?: string) => update(bus, taskId, contextId, s, t)
    const abort = new AbortController()
    try {
      if (
        !text ||
        text.length > 64000 ||
        content(userMessage.parts.filter((p) => p.content?.$case === 'text')).length > 16000 ||
        userMessage.parts.some((p) => p.content?.$case !== 'text' && p.content?.$case !== 'data')
      ) {
        status(
          'INPUT_REQUIRED',
          '请提交文本或 JSON 材料。文本限 16000 字符，含附件总计限 64000 字符。',
        )
        return
      }
      if (active.size >= budget.concurrent) {
        status('REJECTED', '当前服务繁忙，请稍后重试。')
        return
      }
      active.set(taskId, { contextId, abort })
      const self = identity()
      const route = trace(self.id, text, userMessage.metadata?.researchLab)
      const remaining = route.deadline - Date.now()
      if (remaining <= 0) throw new Error('超时')
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(remaining)])
      const headers = context.state.get(STATE_HEADERS_KEY) as RequestHeaders | undefined
      const prompt = previous ? '此前对话（仅供参考）\n' + previous + '\n本轮请求\n' + text : text
      const result = await run(
        role,
        self,
        route,
        prompt,
        signal,
        (s) => {
          if (!signal.aborted) status('WORKING', s)
        },
        () => db.reserve(),
        fromRequest(userMessage.messageId, headers),
        JSON.parse(readFileSync('/run/model', 'utf8')),
      )
      signal.throwIfAborted()
      if (result.output === undefined) {
        status('INPUT_REQUIRED', result.question)
        return
      }
      const artifactId = randomUUID()
      const chunks = result.output.match(/[\s\S]{1,600}/gu)!
      chunks.forEach((chunk, i) =>
        bus.publish({
          kind: 'artifactUpdate',
          data: TaskArtifactUpdateEvent.fromJSON({
            taskId,
            contextId,
            append: i > 0,
            lastChunk: i === chunks.length - 1,
            artifact: {
              artifactId,
              name: name + ' · 成果',
              parts: [{ text: chunk }],
              metadata: i ? undefined : { sources: result.sources, calls: result.calls },
            },
          }),
        }),
      )
      status('COMPLETED')
    } catch (error) {
      if (!abort.signal.aborted) {
        const code = (error as { statusCode?: number }).statusCode
        console.warn('任务失败', taskId, typeof code === 'number' ? code : 'execution')
        const timedOut =
          (error instanceof Error && error.name === 'TimeoutError') || code === 524 || code === 504
        const reason = timedOut ? '超时' : error instanceof Error ? error.message : ''
        const errors = new Map([
          ['输出超限', '本次输出超过预算，请缩小任务范围。'],
          ['工具请求未执行', '模型返回未执行的工具请求，未生成可用成果。'],
          ['缺少 DOI 来源', '发现未核实的 DOI，请补充文献或重新检索。'],
          ['重复委托', '已处理相同委托，请提供新的问题或材料。'],
          ['今日预算已用完', '该服务今日的模型预算已用完。'],
          ['超时', '任务或模型服务响应超时，请核对已有成果后再决定是否重试。'],
        ])
        status(
          'FAILED',
          code === 401
            ? '模型认证失败，请检查服务配置。'
            : (errors.get(reason) ?? '任务未完成，请检查模型服务、调用预算或超时情况。'),
        )
      }
    } finally {
      active.delete(taskId)
      if (!abort.signal.aborted) bus.finished()
    }
  },
  async cancelTask(taskId, bus) {
    const live = active.get(taskId)
    live?.abort.abort()
    const contextId = live?.contextId ?? (await db.load(taskId))?.contextId
    if (contextId) update(bus, taskId, contextId, 'CANCELED')
    bus.finished()
  },
})
const app = express()
app.get('/.well-known/agent-card.json', (_, res) => {
  res.json(AgentCard.toJSON(card))
})
app.options('/rpc', (_, res) => {
  res.sendStatus(204)
})
app.use(
  '/rpc',
  (req, res, next) => {
    if (
      !existsSync(file) ||
      req.headers.cookie ||
      req.headers['x-shunhua'] ||
      req.headers.authorization !== 'Bearer ' + identity().token
    ) {
      res.sendStatus(401)
      return
    }
    next()
  },
  jsonRpcHandler({ requestHandler, userBuilder: UserBuilder.noAuthentication }),
)
app.listen(port, '0.0.0.0')
