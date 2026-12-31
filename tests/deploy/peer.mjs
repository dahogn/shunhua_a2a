/* global fetch, Headers, AbortSignal */
// 与被测 Server 独立运行。测试身份仅经 stdin 交付，stdout 只报告验收进度。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { createInterface } from 'node:readline'
import express from 'express'
import {
  AgentCard,
  GetTaskRequest,
  Message,
  SendMessageRequest,
  Task,
  TaskArtifactUpdateEvent,
  TaskState,
  TaskStatusUpdateEvent,
} from '@a2a-js/sdk'
import {
  ClientFactory,
  DefaultAgentCardResolver,
  JsonRpcTransportFactory,
} from '@a2a-js/sdk/client'
import { DefaultRequestHandler, InMemoryTaskStore } from '@a2a-js/sdk/server'
import { jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express'

const [, , name, port] = process.argv
const card = AgentCard.fromJSON({
  name,
  version: '1.0',
  description: '分段整理文本',
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  supportedInterfaces: [
    { protocolBinding: 'JSONRPC', protocolVersion: '1.0', url: 'http://gateway:' + port + '/rpc' },
  ],
  capabilities: { streaming: true },
  skills: [{ id: 'summary', name: '摘要', description: '生成测试摘要', tags: ['验收'] }],
})
const requestHandler = new DefaultRequestHandler(card, new InMemoryTaskStore(), {
  async execute({ userMessage, taskId, contextId }, bus) {
    if (userMessage.messageId === 'ping') {
      bus.publish({
        kind: 'message',
        data: Message.fromJSON({
          messageId: 'ack',
          role: 'ROLE_AGENT',
          parts: [{ text: name }],
          contextId,
        }),
      })
    } else {
      bus.publish({
        kind: 'task',
        data: Task.fromJSON({ id: taskId, contextId, status: { state: 'TASK_STATE_WORKING' } }),
      })
      bus.publish({
        kind: 'artifactUpdate',
        data: TaskArtifactUpdateEvent.fromJSON({
          taskId,
          contextId,
          lastChunk: true,
          artifact: { artifactId: 'summary', parts: [{ text: name + '已核对' }] },
        }),
      })
      bus.publish({
        kind: 'statusUpdate',
        data: TaskStatusUpdateEvent.fromJSON({
          taskId,
          contextId,
          status: { state: 'TASK_STATE_COMPLETED' },
        }),
      })
    }
    bus.finished()
  },
  async cancelTask() {
    throw new Error('No active task')
  },
})
const app = express()
app.get('/.well-known/agent-card.json', (_, res) => res.json(AgentCard.toJSON(card)))
app.options('/rpc', (_, res) => res.sendStatus(204))
app.use(
  '/rpc',
  (req, res, next) => {
    if (req.headers.authorization || req.headers.cookie) return res.sendStatus(401)
    next()
  },
  jsonRpcHandler({ requestHandler, userBuilder: UserBuilder.noAuthentication }),
)
const server = app.listen(Number(port), '0.0.0.0')
await once(server, 'listening')
process.stdout.write('ready\n')

const input = (messageId) =>
  SendMessageRequest.fromJSON({
    message: { messageId, role: 'ROLE_USER', parts: [{ text: name + '请求核对' }] },
  })
for await (const line of createInterface({ input: process.stdin })) {
  const { key, space, target, delegated } = JSON.parse(line)
  const origin = 'http://127.0.0.1:4173'
  const catalog = origin + '/spaces/' + space + '/agents'
  const prefix = catalog + '/' + target + '/'
  const fetchImpl = (url, init) => {
    assert.ok([catalog, prefix, prefix + '.well-known/agent-card.json'].includes(String(url)))
    const headers = new Headers(init?.headers)
    headers.set('Authorization', 'Bearer ' + key)
    return fetch(url, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(10000) })
  }
  const agents = await (await fetchImpl(catalog)).json()
  const peer = agents.find((row) => row.id === target)
  assert.equal(peer.gatewayCardUrl, prefix + '.well-known/agent-card.json')
  const client = await new ClientFactory({
    cardResolver: new DefaultAgentCardResolver({ fetchImpl }),
    transports: [new JsonRpcTransportFactory({ fetchImpl })],
  }).createFromUrl(prefix)
  assert.equal((await client.getAgentCard()).name, peer.name)
  if (delegated) {
    const reply = await client.sendMessage(input('delegate'))
    assert.equal(reply.parts[0].content.value, delegated)
    process.stdout.write('verified\n')
    continue
  }
  const reply = await client.sendMessage(input('ping'))
  assert.equal(reply.parts[0].content.value, peer.name)
  const events = []
  for await (const frame of client.sendMessageStream(input('summary'))) events.push(frame.payload)
  assert.deepEqual(
    events.map((e) => e.$case),
    ['task', 'artifactUpdate', 'statusUpdate'],
  )
  const { id, contextId } = events[0].value
  const task = await client.getTask(GetTaskRequest.fromJSON({ id }))
  assert.equal(task.id, id)
  assert.equal(task.contextId, contextId)
  assert.equal(task.status.state, TaskState.TASK_STATE_COMPLETED)
  assert.equal(task.artifacts[0].parts[0].content.value, peer.name + '已核对')
  process.stdout.write('verified\n')
}
server.close()
