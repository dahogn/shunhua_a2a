import { randomBytes } from 'node:crypto'
import { SendMessageRequest } from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import type { InvocationPage } from '../../packages/contracts/src/index.js'
import { gatewaySpace, sdkClient } from '../e2e/gateway-fixture.js'
import { testServer } from '../e2e/test-server.js'
import { share } from '../connector/peer.js'
import { a2aCli, cardPath, origin, pythonAgent } from './tools.js'

type CLI = Awaited<ReturnType<typeof a2aCli>>

async function exercise(cli: CLI, url: string, name: string, reply: string, stream: string) {
  const cardUrl = url + cardPath
  const [, , space, , agent] = new URL(url).pathname.split('/')
  const [card] = await cli.call('card', 'get', cardUrl)
  expect(card).toMatchObject({
    name,
    capabilities: { streaming: true },
    supportedInterfaces: [
      { protocolVersion: '1.0', protocolBinding: 'JSONRPC', url },
      { protocolVersion: '1.0', protocolBinding: 'HTTP+JSON', url: url + 'rest' },
      {
        protocolVersion: '1.0',
        protocolBinding: 'GRPC',
        url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:5402\/?$/),
        tenant: space + '.' + agent,
      },
    ],
  })
  const json = ['-a', cardUrl, '--transport', 'jsonrpc']
  const rest = ['-a', cardUrl, '--transport', 'rest']
  // 只有隔离的回环测试端口使用明文 HTTP/2。
  const grpc = [
    '-a',
    cardUrl,
    '--transport',
    'grpc',
    '--tenant',
    card.supportedInterfaces[2].tenant,
    '--insecure',
  ]
  expect(await cli.call('send', ...json, 'echo')).toMatchObject([
    { message: { role: 'ROLE_AGENT', parts: [{ text: reply }] } },
  ])
  const frames = await cli.call('send', ...rest, '--stream', stream)
  expect(frames).toHaveLength(4)
  expect(frames[0]).toMatchObject({ task: { status: { state: 'TASK_STATE_WORKING' } } })
  const { id: taskId, contextId } = frames[0].task
  expect(taskId).toBeTruthy()
  expect(contextId).toBeTruthy()
  const chunks = frames.slice(1, 3).map((event) => event.artifactUpdate)
  expect(chunks).toMatchObject(
    ['舜', '华'].map((text) => ({
      taskId,
      contextId,
      artifact: { artifactId: 'output', parts: [{ text }] },
    })),
  )
  expect(chunks.map((c) => [c.append ?? false, c.lastChunk ?? false])).toEqual([
    [false, false],
    [true, true],
  ])
  expect(frames.at(-1)).toMatchObject({
    statusUpdate: { taskId, contextId, status: { state: 'TASK_STATE_COMPLETED' } },
  })
  const start = async () => {
    const [value] = await cli.call('send', ...json, 'start')
    expect(value).toMatchObject({ task: { status: { state: 'TASK_STATE_INPUT_REQUIRED' } } })
    const { id, contextId } = value.task
    expect(id).toBeTruthy()
    expect(contextId).toBeTruthy()
    return { id, contextId }
  }
  const turn = await start()
  const completed = [{ task: { ...turn, status: { state: 'TASK_STATE_COMPLETED' } } }]
  expect(
    await cli.call('send', ...rest, '--task-id', turn.id, '--context-id', turn.contextId, 'answer'),
  ).toMatchObject(completed)
  expect(await cli.call('task', 'get', ...grpc, turn.id)).toMatchObject(completed)
  const next = await start()
  expect(next.id).not.toBe(turn.id)
  const canceled = [{ task: { ...next, status: { state: 'TASK_STATE_CANCELED' } } }]
  expect(await cli.call('task', 'cancel', ...grpc, next.id)).toMatchObject(canceled)
  expect(await cli.call('task', 'get', ...json, next.id)).toMatchObject(canceled)
}

test('官方 CLI 跨绑定操作直接接入与隧道服务，两个 SDK 各自发起一次委托', async ({ playwright }) => {
  test.setTimeout(300_000)
  const cardUrl = origin + '/' + cardPath
  const rpc = origin + '/rpc'
  const { baseURL, request, close } = await testServer(playwright, {
    PORT: '3402',
    GRPC_PORT: '5402',
    TRUSTED_AGENT_CARD_URLS: cardUrl,
    TRUSTED_AGENT_RPC_URLS: rpc,
  })
  const cleanup = new AsyncDisposableStack()
  cleanup.defer(close)
  try {
    const team = await gatewaySpace(request, '跨语言验证')
    cleanup.defer(team.dispose)
    const { space, base } = team
    const member = await playwright.request.newContext({ baseURL })
    cleanup.defer(() => member.dispose())
    const { id } = await team.post(base + '/registry', { name: 'Python 核对' })
    const registry = base + '/registry/' + id
    const key = await team.issue(registry + '/key')
    const token = randomBytes(32).toString('hex')
    const peer = await share(
      member,
      baseURL,
      space,
      id,
      async (email) => (await team.post(base + '/invitations', { email })).id,
    )
    cleanup.defer(peer.stop)
    const address = (id: string) => baseURL + '/spaces/' + space + '/agents/' + id + '/'
    cleanup.defer(await pythonAgent(address(peer.id), key, token))
    const published = await request.put(registry + '/server', {
      headers: { 'X-Shunhua': 'web' },
      data: { cardUrl, upstream: { mode: 'bearer', url: rpc, token } },
    })
    expect(published.ok(), '注册 Python 服务 ' + published.status()).toBe(true)
    const personal = await team.issue()
    const cli = await a2aCli(personal)
    cleanup.defer(cli.close)
    for (const target of [id, peer.id]) {
      const client = await sdkClient(address(target), personal)
      const response = await client.sendMessage(
        SendMessageRequest.fromJSON({
          message: { messageId: 'delegate', role: 'ROLE_USER', parts: [{ text: 'delegate' }] },
        }),
        { signal: AbortSignal.timeout(30000) },
      )
      expect(response).toMatchObject({ parts: [{ content: { value: '已核对 舜华' } }] })
    }
    await exercise(cli, address(id), 'Python 核对', 'Python 应答', 'stream')
    await exercise(cli, address(peer.id), '本机校对', 'echo', '生成样例产物')

    const { items }: InvocationPage = await (
      await request.get(base + '/invocations?order=asc&pageSize=50')
    ).json()
    expect(items).toHaveLength(20)
    const user = 'user:' + (await (await request.get('/api/me')).json()).user.id
    for (const [i, target] of [id, peer.id].entries()) {
      const [parent, child] = items.slice(2 * i)
      expect(parent).toMatchObject({ caller: user, targetId: target, method: 'SendMessage' })
      expect(parent.traceId).toMatch(/^[a-f0-9]{32}$/)
      expect(child).toMatchObject({
        caller: 'agent:' + target,
        targetId: target === id ? peer.id : id,
        clientBinding: 'JSONRPC',
        method: 'SendStreamingMessage',
        taskState: 'TASK_STATE_COMPLETED',
        parentInvocationId: parent.id,
        traceId: parent.traceId,
        parentSpanId: parent.spanId,
      })
      const calls = items.slice(4).filter((row) => row.targetId === target)
      expect(calls.map((r) => [r.clientBinding, r.method])).toEqual([
        ['JSONRPC', 'SendMessage'],
        ['HTTP+JSON', 'SendStreamingMessage'],
        ['JSONRPC', 'SendMessage'],
        ['HTTP+JSON', 'SendMessage'],
        ['GRPC', 'GetTask'],
        ['JSONRPC', 'SendMessage'],
        ['GRPC', 'CancelTask'],
        ['JSONRPC', 'GetTask'],
      ])
      for (const call of calls) expect(call.caller).toBe(user)
    }
    for (const row of items)
      expect(row).toMatchObject({
        upstreamBinding: 'JSONRPC',
        upstreamVersion: '1.0',
        status: 'OK',
      })
  } finally {
    await cleanup.disposeAsync()
  }
})
