import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import express from 'express'
import type { AgentCard } from 'a2a-v03'
import { DefaultRequestHandler, InMemoryTaskStore, type AgentExecutor } from 'a2a-v03/server'
import { agentCardHandler, jsonRpcHandler, UserBuilder } from 'a2a-v03/server/express'
import { legacyCard, legacyRpc } from './card-source.js'

// 使用独立的官方 0.3 SDK 实际执行消息、保存任务和管理订阅。
export async function startLegacyAgent() {
  const token = randomUUID()
  const calls: string[] = []
  const card: AgentCard = {
    name: '字数助手',
    description: '统计输入的字符数',
    url: legacyRpc,
    version: '1',
    protocolVersion: '0.3.0',
    supportsAuthenticatedExtendedCard: true,
    capabilities: { streaming: true },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    securitySchemes: { auth: { type: 'http', scheme: 'bearer' } },
    security: [{ auth: [] }],
    skills: [{ id: 'count', name: '计数', description: '计算字符数', tags: ['文本'] }],
  }
  const store = new InMemoryTaskStore()
  const executor: AgentExecutor = {
    async execute({ taskId, contextId, task, userMessage }, bus) {
      const part = userMessage.parts[0]
      const text = part.kind === 'text' ? part.text : ''
      const parts = [{ kind: 'text' as const, text: '字符数 ' + [...text].length }]
      if (!task && text !== '等待输入' && text !== '持续统计') {
        bus.publish({
          kind: 'message',
          messageId: randomUUID(),
          role: 'agent',
          parts: [...parts, ...userMessage.parts.slice(1)],
        })
        bus.finished()
        return
      }
      const ids = { taskId, contextId }
      bus.publish({ ...task, kind: 'task', id: taskId, contextId, status: { state: 'working' } })
      if (text === '持续统计') return
      if (task)
        bus.publish({
          kind: 'artifact-update',
          ...ids,
          artifact: { artifactId: 'count', parts },
          lastChunk: true,
        })
      bus.publish({
        kind: 'status-update',
        ...ids,
        status: { state: task ? 'completed' : 'input-required' },
        final: true,
      })
      bus.finished()
    },
    async cancelTask(taskId, bus) {
      const task = await store.load(taskId)
      if (!task) throw new Error('未找到任务')
      bus.publish({
        kind: 'status-update',
        taskId,
        contextId: task.contextId,
        status: { state: 'canceled' },
        final: true,
      })
      bus.finished()
    },
  }
  const handler = new DefaultRequestHandler(
    card,
    store,
    executor,
    undefined,
    undefined,
    undefined,
    async () => ({ ...card, description: '已授权的字数助手' }),
  )
  const app = express()
  app.use('/card', agentCardHandler({ agentCardProvider: handler }))
  app.use(
    '/rpc',
    express.json(),
    (req, res, next) => {
      if (req.method !== 'POST') return next()
      if (
        req.headers.authorization !== 'Bearer ' + token ||
        req.headers.cookie ||
        req.headers['a2a-version'] ||
        req.headers['x-shunhua']
      )
        return res.sendStatus(401)
      calls.push(req.body.method)
      next()
    },
    jsonRpcHandler({ requestHandler: handler, userBuilder: UserBuilder.noAuthentication }),
  )
  const server = app.listen(Number(new URL(legacyCard).port), '127.0.0.1')
  await once(server, 'listening')
  return { server, token, calls }
}
