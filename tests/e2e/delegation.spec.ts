import { once } from 'node:events'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import { expect, test } from '@playwright/test'
import type { InvocationPage } from '../../packages/contracts/src/index.js'
import { gatewaySpace } from './gateway-fixture.js'
import { testServer } from './test-server.js'

const [a, b, c, d] = [0, 1, 2, 3]
const origins = [a, b, c, d].map((i) => 'http://127.0.0.1:' + (5226 + i))
const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'

test('可信委托按祖先防环、按根限制深度和并发分支的共享次数', async ({ playwright }) => {
  test.skip(!!process.env.WEB_URL, '需要隔离的网关及受控委托服务')
  test.setTimeout(60000)
  const gateway = await testServer(playwright, {
    PORT: '3598',
    GRPC_PORT: '5598',
    GATEWAY_CHAIN_MAX_DEPTH: '3',
    GATEWAY_CHAIN_MAX_CALLS: '5',
    TRUSTED_AGENT_CARD_URLS: origins.map((url) => url + '/card').join(','),
    TRUSTED_AGENT_RPC_URLS: origins.map((url) => url + '/rpc').join(','),
  })
  const { request, baseURL } = gateway
  const peers: { id: string; key: string }[] = []
  const received: string[] = []
  const codes = new Map<string, number>()
  const barrier = Promise.withResolvers<void>()
  let dispose: (() => Promise<void>) | undefined
  let prefix = ''
  async function send(key: string, to: number, name: string, link?: string) {
    const response = await fetch(prefix + peers[to].id + '/', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        'A2A-Version': '1.0',
        traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
        ...(link && { 'X-Shunhua-Parent-Link': link }),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: name,
        method: 'SendMessage',
        params: { message: { messageId: name, role: 'ROLE_USER', parts: [{ text: name }] } },
      }),
      signal: AbortSignal.timeout(12000),
    })
    const body = await response.text()
    const status = response.ok && !JSON.parse(body).result?.message ? 0 : response.status
    codes.set(name, status)
  }

  const servers = origins.map((origin, index) =>
    createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json')
      if (req.method === 'OPTIONS') return res.writeHead(204).end()
      if (req.url === '/card')
        return res.end(
          JSON.stringify({
            name: '委托服务 ' + index,
            description: '受控协作',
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
      const { id } = (await json(req)) as { id: string }
      received.push(id)
      const link = req.headers['x-shunhua-invocation-link']
      if (typeof link !== 'string') return res.writeHead(500).end()
      const next = (to: number, name: string) => send(peers[index].key, to, name, link)
      try {
        if (id === 'root') await next(b, 'middle')
        if (id === 'middle') {
          await next(a, 'cycle')
          await send(peers[index].key, a, 'same-trace')
        }
        if (id === 'from-a') await next(a, 'back-to-a')
        if (id === 'first') await next(b, 'second')
        if (id === 'second') await next(c, 'third')
        if (id === 'third') await next(d, 'fourth')
        if (id === 'fork') await Promise.all([next(b, 'left'), next(c, 'right')])
        if (id === 'left' || id === 'right') {
          // 两个分支同时争用余下的两次额度，各自重复访问同一目标。
          if (received.includes('left') && received.includes('right')) barrier.resolve()
          await barrier.promise
          await Promise.all([0, 1, 2].map((n) => next(d, id + '-' + n)))
        }
      } catch {
        return res.writeHead(500).end()
      }
      const message = { messageId: id, role: 'ROLE_AGENT', parts: [{ text: '收到' }] }
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { message } }))
    }),
  )
  try {
    const scope = await gatewaySpace(request, '委托限制')
    dispose = scope.dispose
    const { base, space, post, issue } = scope
    prefix = baseURL + '/spaces/' + space + '/agents/'
    for (const [i, server] of servers.entries()) {
      await once(server.listen(5226 + i, '127.0.0.1'), 'listening')
      const { id } = await post(base + '/registry', { cardUrl: origins[i] + '/card', client: true })
      peers.push({ id, key: await issue(base + '/registry/' + id + '/key') })
    }
    const key = await issue()
    await send(key, a, 'root')
    await send(peers[a].key, b, 'from-a')
    await send(key, a, 'first')
    expect(received).toEqual(['root', 'middle', 'same-trace', 'from-a', 'first', 'second', 'third'])
    for (const name of ['cycle', 'back-to-a', 'fourth']) expect(codes.get(name)).toBe(429)
    const start = received.length
    await send(key, a, 'fork')
    const branch = received.slice(start)
    expect(branch).toHaveLength(5)
    expect(branch).toEqual(expect.arrayContaining(['fork', 'left', 'right']))
    expect(new Set(branch).size).toBe(5)
    for (const name of received) expect(codes.get(name), name).toBe(200)
    expect([...codes.values()].filter((status) => status === 429)).toHaveLength(7)

    const revoked = await request.delete(base + '/registry/' + peers[b].id + '/key', {
      headers: { 'X-Shunhua': 'web' },
    })
    expect(revoked.ok()).toBe(true)
    await send(peers[b].key, a, 'revoked')
    expect(codes.get('revoked')).toBe(401)
    expect(received).not.toContain('revoked')

    const { items }: InvocationPage = await (
      await request.get(base + '/invocations?pageSize=100')
    ).json()
    expect(items).toHaveLength(received.length + 7)
    expect(items.every((row) => row.traceId === traceId)).toBe(true)
    const independent = items.filter((row) => !row.parentInvocationId)
    expect(independent).toHaveLength(5)
    expect(independent).toContainEqual(
      expect.objectContaining({
        caller: 'agent:' + peers[b].id,
        targetId: peers[a].id,
        status: 'OK',
      }),
    )
    const denied = items.filter((row) => row.failure)
    expect(denied.map((row) => row.failure).sort()).toEqual([
      'CHAIN_BUDGET',
      'CHAIN_BUDGET',
      'CHAIN_BUDGET',
      'CHAIN_BUDGET',
      'CHAIN_CYCLE',
      'CHAIN_CYCLE',
      'CHAIN_DEPTH',
    ])
    for (const row of denied) {
      expect(row).toMatchObject({ forwardedAt: null, status: 'ERROR' })
      const parent = items.find((candidate) => candidate.id === row.parentInvocationId)
      expect(parent).toMatchObject({ targetId: row.caller.slice(6), status: 'OK' })
    }
  } finally {
    barrier.resolve()
    for (const server of servers) {
      server.close()
      server.closeAllConnections()
    }
    try {
      await dispose?.()
    } finally {
      await gateway.close()
    }
  }
})
