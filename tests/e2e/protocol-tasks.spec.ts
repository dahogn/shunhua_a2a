import { once } from 'node:events'
import express from 'express'
import {
  AgentCard,
  CancelTaskRequest,
  GetTaskRequest,
  ListTasksRequest,
  SendMessageRequest,
  SubscribeToTaskRequest,
  Task,
  TaskState,
  TaskStatusUpdateEvent,
} from '@a2a-js/sdk'
import { ClientFactory, type Client } from '@a2a-js/sdk/client'
import { TaskNotFoundError } from '@a2a-js/sdk/errors'
import { DefaultRequestHandler, InMemoryTaskStore } from '@a2a-js/sdk/server'
import { jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express'
import { expect, test } from '@playwright/test'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'

const direct = 'http://127.0.0.1:5215'
const rpc = direct + '/rpc'
const name = '多轮任务'
const {
  TASK_STATE_WORKING: working,
  TASK_STATE_INPUT_REQUIRED: waiting,
  TASK_STATE_CANCELED: canceled,
} = TaskState

async function taskAgent() {
  const card = AgentCard.fromJSON({
    name,
    description: '补充输入后等待取消',
    version: '1.0.0',
    supportedInterfaces: [{ url: rpc, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }],
    capabilities: { streaming: true },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [{ id: 'wait', name, description: '等待补充输入', tags: ['test'] }],
  })
  const received: string[] = []
  const active = new Map<string, { contextId: string; done: () => void }>()
  const requestHandler = new DefaultRequestHandler(card, new InMemoryTaskStore(), {
    async execute({ taskId, contextId, task }, bus) {
      bus.publish({
        kind: 'task',
        data: Task.fromJSON({ id: taskId, contextId, status: { state: working } }),
      })
      if (!task) {
        bus.publish({
          kind: 'statusUpdate',
          data: TaskStatusUpdateEvent.fromJSON({
            taskId,
            contextId,
            status: { state: waiting },
          }),
        })
        return
      }
      // 让订阅者看到服务端真实在途的任务。取消信号代替定时器。
      await new Promise<void>((done) => active.set(taskId, { contextId, done }))
    },
    async cancelTask(taskId, bus) {
      const current = active.get(taskId)
      if (!current) throw new Error('没有对应的在途任务')
      bus.publish({
        kind: 'statusUpdate',
        data: TaskStatusUpdateEvent.fromJSON({
          taskId,
          contextId: current.contextId,
          status: { state: canceled },
        }),
      })
      active.delete(taskId)
      current.done()
    },
  })
  const app = express()
  app.get('/.well-known/agent-card.json', (_, res) => res.json(AgentCard.toJSON(card)))
  app.options('/rpc', (_, res) => res.sendStatus(204))
  app.post('/rpc', express.json(), (req, res, next) => {
    received.push(req.body.method)
    if (req.headers.authorization || req.headers.cookie) return res.sendStatus(401)
    next()
  })
  app.use('/rpc', jsonRpcHandler({ requestHandler, userBuilder: UserBuilder.noAuthentication }))
  const server = app.listen(5215, '127.0.0.1')
  await once(server, 'listening')
  return {
    received,
    close() {
      for (const job of active.values()) job.done()
      server.close()
      server.closeAllConnections()
    },
  }
}

async function exercise(first: Client, next = first, outsider?: Client) {
  const start = SendMessageRequest.fromJSON({
    message: { messageId: 'start', role: 'ROLE_USER', parts: [{ text: '开始' }] },
  })
  const events = []
  for await (const event of first.sendMessageStream(start)) events.push(event)
  const initial = events[0]?.payload
  if (initial?.$case !== 'task') throw new Error('期待任务快照')
  const { id, contextId } = initial.value
  expect(id).toBeTruthy()
  expect(contextId).toBeTruthy()
  expect(events).toMatchObject([
    { payload: { $case: 'task', value: { status: { state: working } } } },
    {
      payload: {
        $case: 'statusUpdate',
        value: { taskId: id, contextId, status: { state: waiting } },
      },
    },
  ])
  const follow = SendMessageRequest.fromJSON({
    message: {
      messageId: 'answer',
      taskId: id,
      contextId,
      role: 'ROLE_USER',
      parts: [{ text: '补充' }],
    },
    configuration: { returnImmediately: true },
  })
  const get = GetTaskRequest.fromJSON({ id })
  const watch = SubscribeToTaskRequest.fromJSON({ id })
  const cancel = CancelTaskRequest.fromJSON({ id })
  if (outsider) {
    for (const op of [
      () => outsider.sendMessage(follow),
      () => outsider.getTask(get),
      () => outsider.resubscribeTask(watch).next(),
      () => outsider.cancelTask(cancel),
    ])
      await expect(op()).rejects.toBeInstanceOf(TaskNotFoundError)
  }
  await expect(next.sendMessage(follow)).resolves.toMatchObject({
    id,
    contextId,
    status: { state: working },
  })
  const inFlight = await first.getTask(get)
  expect(inFlight.history.map((m) => m.messageId)).toEqual(['start', 'answer'])
  const list = await next.listTasks(
    ListTasksRequest.fromJSON({ contextId, historyLength: 1, status: working }),
  )
  expect(list).toMatchObject({
    tasks: [{ id, contextId, history: [{ messageId: 'answer' }] }],
    totalSize: 1,
    nextPageToken: '',
  })
  const updates = next.resubscribeTask(watch, { signal: AbortSignal.timeout(10000) })
  const snapshot = await updates.next()
  expect(snapshot.value).toMatchObject({
    payload: { $case: 'task', value: { id, contextId, status: { state: working } } },
  })
  const stopped = { id, contextId, status: { state: canceled } }
  await expect(first.cancelTask(cancel)).resolves.toMatchObject(stopped)
  const remaining = []
  for await (const event of updates) remaining.push(event)
  expect(remaining).toMatchObject([
    {
      payload: {
        $case: 'statusUpdate',
        value: { taskId: id, contextId, status: { state: canceled } },
      },
    },
  ])
  await expect(next.getTask({ ...get, historyLength: 0 })).resolves.toMatchObject({
    ...stopped,
    history: [],
  })
}

test('官方 SDK 多轮任务直连和跨绑定续答对照，订阅与取消按身份隔离', async ({
  request,
  baseURL,
}) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  const { base, post, issue, dispose, space } = await gatewaySpace(request, name)
  const agent = await taskAgent()
  try {
    await exercise(await new ClientFactory().createFromUrl(direct))
    const calls = agent.received.splice(0)
    expect(calls).toEqual([
      'SendStreamingMessage',
      'SendMessage',
      'GetTask',
      'ListTasks',
      'SubscribeToTask',
      'CancelTask',
      'GetTask',
    ])
    const { id } = await post(base + '/registry', {
      cardUrl: direct + '/.well-known/agent-card.json',
    })
    const { id: other } = await post(base + '/registry', { name: '旁观者' })
    const gateway = baseURL + '/spaces/' + space + '/agents/' + id + '/'
    const key = await issue()
    const outsider = await sdkClient(gateway, await issue(base + '/registry/' + other + '/key'))
    await exercise(await sdkClient(gateway, key), await sdkClient(gateway, key, true), outsider)
    expect(agent.received.splice(0)).toEqual(calls)
    await expect(outsider.listTasks(ListTasksRequest.fromJSON({}))).resolves.toMatchObject({
      tasks: [],
      totalSize: 0,
      nextPageToken: '',
    })
    expect(agent.received).toEqual(['ListTasks'])
    const { items } = await (await request.get(base + '/invocations?status=OK')).json()
    for (const [method, clientBinding, taskState] of [
      ['SendStreamingMessage', 'JSONRPC', 'TASK_STATE_INPUT_REQUIRED'],
      ['SendMessage', 'HTTP+JSON', 'TASK_STATE_WORKING'],
      ['SubscribeToTask', 'HTTP+JSON', 'TASK_STATE_CANCELED'],
      ['CancelTask', 'JSONRPC', 'TASK_STATE_CANCELED'],
    ])
      expect(items).toContainEqual(
        expect.objectContaining({
          method,
          clientBinding,
          taskState,
          upstreamBinding: 'JSONRPC',
        }),
      )
  } finally {
    agent.close()
    await dispose()
  }
})
