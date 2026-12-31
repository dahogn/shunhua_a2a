import { once } from 'node:events'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import * as grpc from '@grpc/grpc-js'
import { A2AService } from '@a2a-js/sdk/server/grpc'
import {
  CancelTaskRequest,
  formatSSEEvent,
  GetTaskRequest,
  SendMessageRequest,
  TaskState,
} from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'
import { testServer } from './test-server.js'

const slow = 'http://127.0.0.1:5220'
const fast = 'http://127.0.0.1:5221'
const fastCard = fast + '/.well-known/agent-card.json'
const input = (messageId: string) =>
  SendMessageRequest.fromJSON({
    message: { messageId, role: 'ROLE_USER', parts: [{ text: messageId }] },
  })

// 通过真实 socket 控制首帧、断流和取消。只有到达 RPC 入口的业务请求计入收件数。
function delayedAgent() {
  const received: string[] = []
  const closed = new Set<string>()
  const active = new Map<string, { cancel(): void; cut(): void }>()
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'OPTIONS') return res.end()
    if (req.url === '/card')
      return res.end(
        JSON.stringify({
          name: '限额验收',
          description: '可控任务',
          version: '1',
          supportedInterfaces: [
            { protocolBinding: 'JSONRPC', protocolVersion: '1.0', url: slow + '/rpc' },
          ],
          capabilities: { streaming: true },
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [],
        }),
      )
    const { id, method, params } = (await json(req)) as {
      id: number | string
      method: string
      params: { message?: { messageId: string }; id: string }
    }
    const taskId = params.message?.messageId ?? params.id
    received.push(params.message?.messageId ?? method)
    const contextId = 'ctx-' + taskId
    const reply = (result: object) => ({ jsonrpc: '2.0', id, result })
    const working = { state: 'TASK_STATE_WORKING' }
    const canceled = { state: 'TASK_STATE_CANCELED' }
    const task = { id: taskId, contextId, status: working }
    if (method === 'GetTask') return res.end(JSON.stringify(reply(task)))
    if (method === 'CancelTask') {
      active.get(taskId)?.cancel()
      return res.end(JSON.stringify(reply({ ...task, status: canceled })))
    }
    if (method === 'SendMessage')
      return res.end(
        JSON.stringify(
          reply({
            message: { messageId: taskId, role: 'ROLE_AGENT', parts: [{ text: 'ok' }] },
          }),
        ),
      )
    res.setHeader('Content-Type', 'text/event-stream')
    const update = (status: typeof working) =>
      formatSSEEvent(reply({ statusUpdate: { taskId, contextId, status } }))
    const comment = ': keepalive\n\n'
    res.write(taskId === 'first' ? comment : formatSSEEvent(reply({ task })))
    const timer = setInterval(() => {
      // 注释不产生业务帧。持续更新的流须受总时限约束。
      res.write(taskId === 'first' || taskId === 'idle' ? comment : update(working))
    }, 150)
    active.set(taskId, { cancel: () => res.end(update(canceled)), cut: () => res.destroy() })
    res.once('close', () => {
      clearInterval(timer)
      active.delete(taskId)
      closed.add(taskId)
    })
  })
  return { server, active, received, closed }
}

test('频率与并发按身份和目标隔离，保留任务控制，超时和断流后可再调用', async ({ playwright }) => {
  test.skip(!!process.env.WEB_URL, '需要独立的测试网关与可控上游')
  test.setTimeout(60000)
  const gateway = await testServer(playwright, {
    TRUSTED_AGENT_CARD_URLS: [slow + '/card', fastCard].join(','),
    TRUSTED_AGENT_RPC_URLS: [slow + '/rpc', fast + '/rpc'].join(','),
    GATEWAY_CALLER_CONCURRENCY: '1',
    GATEWAY_TARGET_CONCURRENCY: '2',
    GATEWAY_CALLER_RPS: '30',
    GATEWAY_TARGET_RPS: '60',
    GATEWAY_CONNECT_TIMEOUT_MS: '1000',
    GATEWAY_FIRST_FRAME_TIMEOUT_MS: '900',
    GATEWAY_IDLE_TIMEOUT_MS: '900',
    GATEWAY_TOTAL_TIMEOUT_MS: '4500',
  })
  const { baseURL, request } = gateway
  const delayed = delayedAgent()
  let normal: Awaited<ReturnType<typeof protocolAgent>> | undefined
  let dispose: (() => Promise<void>) | undefined
  try {
    await once(delayed.server.listen(5220, '127.0.0.1'), 'listening')
    normal = await protocolAgent(5221)
    const scope = await gatewaySpace(request, '流量隔离')
    dispose = scope.dispose
    const { base, space, post, issue } = scope
    const registry = base + '/registry'
    const { id: target } = await post(registry, { cardUrl: slow + '/card' })
    const { id: other } = await post(registry, {
      cardUrl: fastCard,
      client: true,
      upstream: { mode: 'bearer', token: normal.token, url: normal.rpc },
    })
    const { id: third } = await post(registry, { name: '第三个调用方' })
    const key = await issue()
    const endpoint = (id: string) => baseURL + '/spaces/' + space + '/agents/' + id + '/'
    const url = endpoint(target)
    const failures: number[] = []
    const check = async (r: Response) => {
      if (r.status === 429) expect(Number(r.headers.get('Retry-After'))).toBeGreaterThan(0)
      if (!r.ok) failures.push(r.status)
    }
    const a = await sdkClient(url, key, false, check)
    const rest = await sdkClient(url, key, true, check)
    const b = await sdkClient(url, await issue(registry + '/' + other + '/key'))
    const thirdKey = await issue(registry + '/' + third + '/key')
    const c = await sdkClient(url, thirdKey, false, check)
    const healthy = await sdkClient(endpoint(other), key)
    const start = async (client: typeof a, id: string) => {
      const stream = client.sendMessageStream(input(id), { signal: AbortSignal.timeout(10000) })
      expect((await stream.next()).value?.payload).toMatchObject({ $case: 'task', value: { id } })
      return stream
    }
    const drain = async (stream: Awaited<ReturnType<typeof start>>) => {
      let last
      for await (const frame of stream) last = frame.payload
      return last
    }

    const first = await start(a, 'cancel')
    await expect(rest.sendMessage(input('pair-limit'))).rejects.toThrow()
    const binary = (await a.getAgentCard()).supportedInterfaces.find(
      (x) => x.protocolBinding === 'GRPC',
    )!
    expect(new URL(binary.url).host).toBe('127.0.0.1:5396')
    const Client = grpc.makeGenericClientConstructor(A2AService, 'A2AService')
    const client = new Client(new URL(binary.url).host, grpc.credentials.createInsecure())
    try {
      const meta = new grpc.Metadata()
      meta.set('authorization', 'Bearer ' + key)
      meta.set('a2a-version', '1.0')
      const status = await new Promise<number | undefined>((resolve) => {
        client.sendMessage(
          { ...input('binary-limit'), tenant: binary.tenant },
          meta,
          (err: grpc.ServiceError | null) => resolve(err?.code),
        )
      })
      expect(status).toBe(grpc.status.RESOURCE_EXHAUSTED)
    } finally {
      client.close()
    }
    const second = await start(b, 'cut')
    await expect(c.sendMessage(input('target-limit'))).rejects.toThrow()
    expect(failures).toEqual([429, 429])
    expect(delayed.received).toEqual(['cancel', 'cut'])
    await expect(healthy.sendMessage(input('independent'))).resolves.toMatchObject({
      messageId: 'reply',
    })
    expect(normal.received).toHaveLength(1)

    const id = 'cancel'
    expect((await rest.getTask(GetTaskRequest.fromJSON({ id }))).status?.state).toBe(
      TaskState.TASK_STATE_WORKING,
    )
    const stopped = { status: { state: TaskState.TASK_STATE_CANCELED } }
    await expect(rest.cancelTask(CancelTaskRequest.fromJSON({ id }))).resolves.toMatchObject(
      stopped,
    )
    await expect(drain(first)).resolves.toMatchObject({ $case: 'statusUpdate', value: stopped })
    await a.sendMessage(input('after-cancel'))
    delayed.active.get('cut')!.cut()
    await expect(drain(second)).rejects.toMatchObject({ cause: expect.any(Error) })
    await b.sendMessage(input('after-cut'))

    await expect(a.sendMessageStream(input('first')).next()).rejects.toThrow()
    expect(failures).toEqual([429, 429, 504])
    for (const mode of ['idle', 'total']) {
      const stream = await start(a, mode)
      await expect(drain(stream)).rejects.toMatchObject({ cause: expect.any(Error) })
    }
    await a.sendMessage(input('after-timeout'))
    await expect.poll(() => delayed.closed.size).toBe(5)
    expect(delayed.active.size).toBe(0)
    expect(delayed.received).toEqual([
      'cancel',
      'cut',
      'GetTask',
      'CancelTask',
      'after-cancel',
      'after-cut',
      'first',
      'idle',
      'total',
      'after-timeout',
    ])
    const { items } = await (
      await request.get(base + '/invocations?status=ERROR&pageSize=100')
    ).json()
    expect(items.map((item: { failure: string }) => item.failure).sort()).toEqual([
      'CONCURRENCY_LIMIT',
      'CONCURRENCY_LIMIT',
      'CONCURRENCY_LIMIT',
      'CONNECTION',
      'FIRST_FRAME_TIMEOUT',
      'IDLE_TIMEOUT',
      'TIMEOUT',
    ])
    for (const item of items) {
      expect(item.forwardedAt === null).toBe(item.failure === 'CONCURRENCY_LIMIT')
      expect(item.firstResponseAt === null).toBe(
        ['CONCURRENCY_LIMIT', 'FIRST_FRAME_TIMEOUT'].includes(item.failure),
      )
    }

    // 复用同一空间、身份和真实服务，独立设置频率。并发发出，避免串行等待跨过计数窗口。
    const limited = await testServer(playwright, {
      PORT: '3496',
      GRPC_PORT: '5496',
      TRUSTED_AGENT_CARD_URLS: fastCard,
      TRUSTED_AGENT_RPC_URLS: fast + '/rpc',
      GATEWAY_CALLER_RPS: '1',
      GATEWAY_TARGET_RPS: '10',
      GATEWAY_CALLER_CONCURRENCY: '8',
      GATEWAY_TARGET_CONCURRENCY: '16',
    })
    try {
      const target = limited.baseURL + new URL(endpoint(other)).pathname
      const rpc = await sdkClient(target, key, false, check)
      const http = await sdkClient(target, key, true, check)
      const independent = await sdkClient(target, thirdKey)
      const burst = await Promise.allSettled(
        [rpc, http, rpc, http].map((client, index) => client.sendMessage(input('burst-' + index))),
      )
      expect(burst.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      expect(failures.slice(3)).toEqual([429, 429, 429])
      expect(normal.received).toHaveLength(2)
      await independent.sendMessage(input('own-rate'))
      expect(normal.received).toHaveLength(3)
      const query = base + '/invocations?status=ERROR&targetId=' + other
      const errors = await (await request.get(query)).json()
      expect(errors.items.map((item: { failure: string }) => item.failure)).toEqual([
        'RATE_LIMIT',
        'RATE_LIMIT',
        'RATE_LIMIT',
      ])
    } finally {
      await limited.close()
    }
  } finally {
    delayed.server.close()
    delayed.server.closeAllConnections()
    normal?.server.close()
    normal?.server.closeAllConnections()
    try {
      await dispose?.()
    } finally {
      await gateway.close()
    }
  }
})
