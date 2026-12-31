import { once } from 'node:events'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import { CancelTaskRequest, GetTaskRequest, SendMessageRequest, TaskState } from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'
import { testServer } from './test-server.js'

const origin = 'http://127.0.0.1:5224'
const healthyCard = 'http://127.0.0.1:5225/.well-known/agent-card.json'
const input = (messageId: string) =>
  SendMessageRequest.fromJSON({
    message: { messageId, role: 'ROLE_USER', parts: [{ text: messageId }] },
  })

function controlledAgent() {
  const agent = { broken: false, probes: [] as number[], received: [] as string[] }
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/card')
      return res.end(
        JSON.stringify({
          name: '可控服务',
          description: '收件后可断开连接',
          version: '1',
          supportedInterfaces: [
            { protocolBinding: 'JSONRPC', protocolVersion: '1.0', url: origin + '/rpc' },
          ],
          capabilities: {},
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [],
        }),
      )
    if (req.url !== '/rpc') return res.writeHead(404).end()
    if (req.method === 'OPTIONS') {
      const status = agent.broken ? 503 : 204
      agent.probes.push(status)
      return res.writeHead(status).end()
    }
    const { id, method, params } = (await json(req)) as {
      id: number | string
      method: string
      params: { message?: { messageId: string }; id: string }
    }
    const taskId = params.message?.messageId ?? params.id
    agent.received.push(params.message?.messageId ?? method)
    const send = method === 'SendMessage'
    if (send && agent.broken) return res.destroy()
    let state = 'TASK_STATE_WORKING'
    if (method === 'CancelTask') state = 'TASK_STATE_CANCELED'
    if (taskId.startsWith('reject')) state = 'TASK_STATE_REJECTED'
    const task = { id: taskId, contextId: 'ctx-' + taskId, status: { state } }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: send ? { task } : task }))
  })
  return { agent, server }
}

test('按目标熔断连接故障，保留任务控制，探测成功后恢复业务', async ({ playwright }) => {
  test.skip(!!process.env.WEB_URL, '需要隔离的网关与可控上游')
  test.setTimeout(60000)
  const gateway = await testServer(playwright, {
    PORT: '3498',
    GRPC_PORT: '5498',
    TRUSTED_AGENT_CARD_URLS: [origin + '/card', healthyCard].join(','),
    TRUSTED_AGENT_RPC_URLS: [origin + '/rpc', new URL('/rpc', healthyCard).href].join(','),
  })
  const { baseURL, request } = gateway
  const { agent, server } = controlledAgent()
  let normal: Awaited<ReturnType<typeof protocolAgent>> | undefined
  let dispose: (() => Promise<void>) | undefined
  try {
    await once(server.listen(5224, '127.0.0.1'), 'listening')
    normal = await protocolAgent(5225)
    const scope = await gatewaySpace(request, '故障隔离')
    dispose = scope.dispose
    const { base, space, post, issue } = scope
    const { id: target } = await post(base + '/registry', { cardUrl: origin + '/card' })
    const { id: other } = await post(base + '/registry', {
      cardUrl: healthyCard,
      upstream: { mode: 'bearer', token: normal.token, url: normal.rpc },
    })
    const key = await issue()
    const endpoint = (id: string) => baseURL + '/spaces/' + space + '/agents/' + id + '/'
    const url = endpoint(target)
    const errors: number[] = []
    const capture = async (r: Response) => {
      if (!r.ok) errors.push(r.status)
    }
    const rpc = await sdkClient(url, key, false, capture)
    const rest = await sdkClient(url, key, true, capture)
    const healthy = await sdkClient(endpoint(other), key)
    const parallel = (phase: string) =>
      expect(healthy.sendMessage(input(phase))).resolves.toMatchObject({ messageId: 'reply' })
    const accepted = (id: string) =>
      expect(rpc.sendMessage(input(id))).resolves.toMatchObject({
        id,
        status: { state: TaskState.TASK_STATE_WORKING },
      })
    await Promise.all([accepted('before'), parallel('before')])

    for (let i = 0; i < 3; i++) {
      const response = await request.post(url, {
        headers: { Authorization: 'Bearer ' + key, 'A2A-Version': '1.0' },
        data: { jsonrpc: '2.0', id: i, method: 'SendMessage', params: {} },
      })
      expect(await response.json()).toMatchObject({ error: { code: -32602 } })
    }
    for (let i = 0; i < 3; i++)
      await expect(rpc.sendMessage(input('reject-' + i))).resolves.toMatchObject({
        status: { state: TaskState.TASK_STATE_REJECTED },
      })
    await accepted('existing')
    agent.broken = true
    for (let i = 0; i < 3; i++) await expect(rpc.sendMessage(input('cut-' + i))).rejects.toThrow()
    await Promise.all([
      expect(rest.sendMessage(input('blocked'))).rejects.toThrow(),
      parallel('during'),
    ])
    expect(errors).toEqual([503])
    const task = { id: 'existing' }
    await expect(rpc.getTask(GetTaskRequest.fromJSON(task))).resolves.toMatchObject(task)
    await expect(rpc.cancelTask(CancelTaskRequest.fromJSON(task))).resolves.toMatchObject({
      ...task,
      status: { state: TaskState.TASK_STATE_CANCELED },
    })

    const check = base + '/agents/' + target + '/check'
    await post(check)
    expect(agent.probes.at(-1)).toBe(503)
    agent.broken = false
    await expect(rpc.sendMessage(input('still-blocked'))).rejects.toThrow()
    expect(errors).toEqual([503, 503])
    await post(check)
    expect(agent.probes.at(-1)).toBe(204)
    await Promise.all([accepted('after'), parallel('after')])

    // 断开时服务已收到业务请求，任何重发、误放行或用消息探测都会增加收件。
    expect(agent.received).toEqual([
      'before',
      'reject-0',
      'reject-1',
      'reject-2',
      'existing',
      'cut-0',
      'cut-1',
      'cut-2',
      'GetTask',
      'CancelTask',
      'after',
    ])
    expect(normal.received).toHaveLength(3)
    const logs = base + '/invocations?targetId=' + target + '&pageSize=100'
    const { items, total } = await (await request.get(logs)).json()
    expect(total).toBe(agent.received.length + 5)
    const count = (reason: string, forwarded: boolean) =>
      items.filter(
        (item: { failure: string | null; forwardedAt: string | null }) =>
          item.failure === reason && !!item.forwardedAt === forwarded,
      ).length
    expect(count('REQUEST', false)).toBe(3)
    expect(count('TASK', true)).toBe(3)
    expect(count('CONNECTION', true)).toBe(3)
    expect(count('CIRCUIT_OPEN', false)).toBe(2)

    // 关闭监听端口，区分建连前失败与收件后断流。恢复后等待后台检查，不用业务消息试探。
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
    for (let i = 0; i < 3; i++)
      await expect(rpc.sendMessage(input('offline-' + i))).rejects.toThrow()
    const checksBefore = agent.probes.length
    await once(server.listen(5224, '127.0.0.1'), 'listening')
    await expect(rpc.sendMessage(input('await-probe'))).rejects.toThrow()
    expect(errors.at(-1)).toBe(503)
    await expect
      .poll(() => agent.probes.length, { timeout: 35000, intervals: [1000] })
      .toBeGreaterThan(checksBefore)
    expect(agent.received.at(-1)).toBe('after')
    await accepted('auto')
    expect(agent.received.at(-1)).toBe('auto')
    const final = await (await request.get(logs)).json()
    expect(
      final.items.filter(
        (i: { failure: string; forwardedAt: string | null }) =>
          i.failure === 'CONNECTION' && !i.forwardedAt,
      ),
    ).toHaveLength(3)
  } finally {
    server.close()
    server.closeAllConnections()
    normal?.server.close()
    normal?.server.closeAllConnections()
    try {
      await dispose?.()
    } finally {
      await gateway.close()
    }
  }
})
