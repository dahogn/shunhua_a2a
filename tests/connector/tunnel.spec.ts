import { randomUUID } from 'node:crypto'
import { GetTaskRequest, SendMessageRequest, StreamResponse, TaskState } from '@a2a-js/sdk'
import { ServiceParameters, withA2AExtensions } from '@a2a-js/sdk/client'
import { expect, test } from '@playwright/test'
import { gatewaySpace, sdkClient } from '../e2e/gateway-fixture.js'
import { extension, protocolAgent } from '../e2e/protocol-agent.js'
import { testServer } from '../e2e/test-server.js'
import { terminal } from './process.js'

const input = (messageId: string) =>
  SendMessageRequest.fromJSON({
    message: {
      messageId,
      role: 'ROLE_USER',
      parts: [
        { text: '通过 Connector' },
        { raw: 'AP8=', filename: 'file.bin', mediaType: 'application/octet-stream' },
      ],
    },
  })
test('双向心跳、SDK 流式通信、断流和网关重启后只恢复获准的连接', async ({ playwright }) => {
  test.setTimeout(165000)
  let wait = Promise.withResolvers<void>()
  const { server, rpc, received, card: localCard } = await protocolAgent(5236, () => wait.promise, {
    anonymous: true,
  })
  const origin = new URL(rpc).origin
  const env = {
    PORT: '3398',
    GRPC_PORT: '5398',
    BETTER_AUTH_SECRET: randomUUID() + randomUUID(),
    // 即使回环 URL 恰好允许直连，离线也只能拒绝。
    TRUSTED_AGENT_CARD_URLS: origin + '/.well-known/agent-card.json',
    TRUSTED_AGENT_RPC_URLS: rpc,
  }
  let api = await testServer(playwright, env)
  const request = await playwright.request.newContext({ baseURL: api.baseURL })
  const owner = await gatewaySpace(request, '本机共享')
  const { email, password } = owner.login
  const { cli, connect } = terminal(randomUUID(), password)
  let link: ReturnType<typeof connect> | undefined
  try {
    await cli(
      [
        'login',
        '--server',
        api.baseURL,
        '--email',
        email,
        '--space',
        owner.space,
        '--password-stdin',
      ],
      password + '\n',
    )
    link = connect(origin)
    const id = await link.online()
    const agent = owner.base + '/agents/' + id
    const history = async () => (await (await request.get(agent + '/changes')).json()).items
    const health = async () => (await (await request.get(agent)).json()).health
    await expect.poll(async () => (await health()).status).toBe('正常')
    const key = await owner.issue()
    const url = api.baseURL + '/spaces/' + owner.space + '/agents/' + id + '/'
    const client = await sdkClient(url, key, false, async (response, body) => {
      if (JSON.parse(body).params?.message?.messageId === 'paired')
        expect(response.headers.get('a2a-extensions')).toBe(extension)
    })
    const card = await client.getAgentCard()
    expect(JSON.stringify(card)).not.toContain(':5236')
    expect(card.capabilities?.streaming).toBe(true)
    const simple = await request.post(agent + '/playground', {
      headers: { 'X-Shunhua': 'web', 'A2A-Version': '1.0', Accept: 'text/event-stream' },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'SendStreamingMessage',
        params: {
          message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: '本地回复' }] },
        },
      },
    })
    expect(received).toHaveLength(1)
    expect(await simple.text()).toContain('本地回复')
    const frames = []
    let taskId = ''
    for await (const frame of client.sendMessageStream(input('stream'))) {
      if (!frames.length) {
        if (frame.payload?.$case !== 'task') throw new Error('应先收到任务')
        taskId = frame.payload.value.id
        // 在第一条流等待时同通道的普通消息仍能完成。
        const reply = await client.sendMessage(input('paired'), {
          serviceParameters: ServiceParameters.create(withA2AExtensions(extension)),
        })
        expect(reply).toMatchObject({ messageId: 'reply', parts: [{}, { filename: 'file.bin' }] })
        wait.resolve()
      }
      frames.push(StreamResponse.toJSON(frame))
    }
    expect(frames).toMatchObject([
      { task: { id: taskId } },
      { artifactUpdate: { artifact: { parts: [{ text: '舜' }] } } },
      { artifactUpdate: { artifact: { parts: [{ text: '华' }] }, lastChunk: true } },
      { statusUpdate: { status: { state: 'TASK_STATE_COMPLETED' } } },
    ])
    expect(received).toHaveLength(3)
    const lookup = () => client.getTask(GetTaskRequest.fromJSON({ id: taskId }))
    await api.close()
    api = await testServer(playwright, env)
    expect(await link.online(2)).toBe(id)
    expect(await history()).toMatchObject([{ kind: 'initial', version: '1.0.0' }])
    await expect(lookup()).resolves.toMatchObject({
      id: taskId,
      status: { state: TaskState.TASK_STATE_COMPLETED },
    })
    expect(received).toHaveLength(4)

    wait = Promise.withResolvers<void>()
    const stream = client.sendMessageStream(input('stream'))[Symbol.asyncIterator]()
    expect((await stream.next()).value?.payload?.$case).toBe('task')
    await link.stop()
    await expect(stream.next()).rejects.toThrow()
    await expect.poll(async () => (await health()).status).toBe('离线')
    const list = await (await request.get(owner.base + '/invocations')).json()
    expect(list.items[0]).toMatchObject({
      failure: 'CONNECTION',
      status: 'ERROR',
      taskState: 'TASK_STATE_WORKING',
    })
    await expect(client.sendMessage(input('offline'))).rejects.toThrow()
    expect(received).toHaveLength(5)
    wait.resolve()
    localCard.version = '1.1.0'
    link = connect(origin)
    expect(await link.online()).toBe(id)
    expect(await history()).toMatchObject([
      { kind: 'changed', previousVersion: '1.0.0', version: '1.1.0', syncedAt: expect.any(String) },
      { kind: 'initial' },
    ])
    await expect(lookup()).resolves.toMatchObject({ id: taskId })
    expect(received.map((r) => r.method)).toEqual([
      'SendStreamingMessage',
      'SendStreamingMessage',
      'SendMessage',
      'GetTask',
      'SendStreamingMessage',
      'GetTask',
    ])
    expect(await (await request.get(owner.base + '/registry')).json()).toHaveLength(1)
    const disabled = await request.patch(owner.base + '/registry/' + id, {
      headers: { 'X-Shunhua': 'web' },
      data: { disabled: true },
    })
    expect(disabled.ok()).toBe(true)
    await expect(client.sendMessage(input('disabled'))).rejects.toThrow()
    await api.close()
    api = await testServer(playwright, env)
    await expect(link.done(false)).resolves.toMatch(/授权|权限/)
    expect(received).toHaveLength(6)
  } finally {
    wait.resolve()
    server.close()
    server.closeAllConnections()
    await link?.stop()
    try {
      await cli(['logout', '--forget-device'])
    } finally {
      try {
        await owner.dispose()
      } finally {
        await request.dispose()
        await api.close()
      }
    }
  }
})
