import { randomBytes } from 'node:crypto'
import { GetTaskRequest, SendMessageRequest, TaskState } from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'
import { testServer } from './test-server.js'

// 让登录会话属于 Playwright 的测试上下文，独立于每次启动的网关。
const port = '3495'
test.use({ baseURL: 'http://127.0.0.1:' + port })

test('网关在首帧后中断，按原请求时限标记失联，原身份可查回已完成的任务', async ({
  playwright,
  request,
}) => {
  test.skip(!!process.env.WEB_URL, '需要可重启的隔离测试网关')
  test.setTimeout(90000)
  const total = 4000
  const gate = Promise.withResolvers<void>()
  const secret = randomBytes(48).toString('base64url')
  const { server, received, rpc, token } = await protocolAgent(5247, () => gate.promise)
  const cardUrl = new URL('/.well-known/agent-card.json', rpc).href
  const start = (timeout: number) =>
    testServer(playwright, {
      PORT: port,
      GRPC_PORT: '5495',
      BETTER_AUTH_SECRET: secret,
      TRUSTED_AGENT_CARD_URLS: cardUrl,
      TRUSTED_AGENT_RPC_URLS: rpc,
      GATEWAY_TOTAL_TIMEOUT_MS: String(timeout),
    })
  let gateway: Awaited<ReturnType<typeof testServer>> | undefined
  let dispose: (() => Promise<void>) | undefined
  try {
    gateway = await start(total)
    const { baseURL } = gateway
    const scope = await gatewaySpace(request, '网关中断')
    dispose = scope.dispose
    const { id } = await scope.post(scope.base + '/registry', {
      cardUrl,
      upstream: { mode: 'bearer', token, url: rpc },
    })
    const endpoint = baseURL + '/spaces/' + scope.space + '/agents/' + id + '/'
    const client = await sdkClient(endpoint, await scope.issue())
    const stream = client.sendMessageStream(
      SendMessageRequest.fromJSON({
        message: { messageId: 'stream', role: 'ROLE_USER', parts: [{ text: '中断后核实' }] },
      }),
      { signal: AbortSignal.timeout(10000) },
    )
    const first = (await stream.next()).value?.payload
    if (first?.$case !== 'task') throw new Error('未收到任务首帧')
    const taskId = first.value.id
    expect(first.value.status?.state).toBe(TaskState.TASK_STATE_WORKING)

    // POSIX 的 SIGTERM 会触发 Nest 优雅停机，需强制中断本用例创建的子进程。
    if (process.platform !== 'win32') process.kill(gateway.pid, 'SIGKILL')
    await gateway.close()
    gateway = undefined
    gate.resolve()
    // 新进程采用更长的时限，确保既有记录按原请求的时限收尾。
    gateway = await start(60000)
    await expect(stream.next()).rejects.toThrow()

    const records = async (query = '') => {
      const response = await request.get(scope.base + '/invocations' + query)
      expect(response.ok()).toBe(true)
      return (await response.json()).items
    }
    const [original] = await records()
    expect(original).toMatchObject({
      method: 'SendStreamingMessage',
      forwardedAt: expect.any(String),
      firstResponseAt: expect.any(String),
      status: 'RUNNING',
      taskState: 'TASK_STATE_WORKING',
    })
    const interrupted = {
      id: original.id,
      status: 'DISCONNECTED',
      failure: 'INTERRUPTED',
      durationMs: null,
      taskState: 'TASK_STATE_WORKING',
    }
    await expect
      .poll(records, { intervals: [26000, 1000], timeout: 45000 })
      .toMatchObject([interrupted])
    expect(received.map((call) => call.method)).toEqual(['SendStreamingMessage'])

    const task = await client.getTask(GetTaskRequest.fromJSON({ id: taskId }))
    expect(task).toMatchObject({
      id: taskId,
      status: { state: TaskState.TASK_STATE_COMPLETED },
      artifacts: [
        {
          artifactId: 'output',
          parts: [{ content: { value: '舜' } }, { content: { value: '华' } }],
        },
      ],
    })
    const related = await records('?order=asc&relatedTo=' + original.id)
    expect(related).toMatchObject([
      { ...interrupted, sameTask: true },
      { method: 'GetTask', status: 'OK', taskState: 'TASK_STATE_COMPLETED', sameTask: true },
    ])
    expect(
      Date.parse(related[0].finishedAt) - Date.parse(original.startedAt),
    ).toBeGreaterThanOrEqual(total + 30000)
    expect(received.map((call) => call.method)).toEqual(['SendStreamingMessage', 'GetTask'])
  } finally {
    gate.resolve()
    server.close()
    server.closeAllConnections()
    try {
      if (gateway) await dispose?.()
    } finally {
      await gateway?.close()
    }
  }
})
