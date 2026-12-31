import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import { SendMessageRequest, SendMessageResponse, Task } from '@a2a-js/sdk'
import { A2AService, type grpcService } from '@a2a-js/sdk/server/grpc'
import * as grpc from '@grpc/grpc-js'
import { expect, test } from '@playwright/test'
import type { InvocationPage } from '../../packages/contracts/src/index.js'
import { gatewaySpace } from './gateway-fixture.js'

const origin = 'http://127.0.0.1:5222'
const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
const parent = '00f067aa0ba902b7'
const incoming = `00-${traceId}-${parent}-01`
const privateHeaders = { baggage: 'tenant=private', tracestate: 'vendor=private' }

test('跨绑定追踪每跳更新 span，外部上下文不能建立委托或取得任务', async ({ request }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  const { space, base, post, issue, dispose } = await gatewaySpace(request, '追踪隔离')
  const task = {
    id: randomUUID(),
    contextId: randomUUID(),
    status: { state: 'TASK_STATE_WORKING' },
  }
  const endpoint = { protocolBinding: 'JSONRPC', protocolVersion: '1.0', url: origin + '/rpc' }
  const card = {
    name: '追踪测试',
    version: '1',
    description: '同一任务由两个绑定服务',
    supportedInterfaces: [endpoint],
    capabilities: {},
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [],
  }
  // 只在上游业务入口采样，按实收的 span 与网关记录逐条核对。
  const received: string[] = []
  let leaked = false
  const http = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/card') return res.end(JSON.stringify(card))
    if (req.method === 'OPTIONS') return res.end()
    if (req.url !== '/rpc') return res.writeHead(404).end()
    if (req.headers.baggage || req.headers.tracestate) leaked = true
    received.push(req.headersDistinct.traceparent?.join(',') ?? '')
    const { id } = (await json(req)) as { id: string }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { task } }))
  })
  const server = new grpc.Server()
  server.addService(A2AService, {
    getTask(call, done) {
      if (call.metadata.get('baggage').length || call.metadata.get('tracestate').length)
        leaked = true
      received.push(call.metadata.get('traceparent').join(','))
      done(null, Task.fromJSON(task))
    },
  } satisfies Partial<ReturnType<typeof grpcService>>)
  let client: grpc.Client | undefined
  try {
    await once(http.listen(5222, '127.0.0.1'), 'listening')
    await new Promise<void>((resolve, reject) =>
      server.bindAsync('127.0.0.1:5223', grpc.ServerCredentials.createInsecure(), (err) =>
        err ? reject(err) : resolve(),
      ),
    )
    const registry = base + '/registry'
    const { id } = await post(registry, { cardUrl: origin + '/card' })
    const rpc = '/spaces/' + space + '/agents/' + id + '/'
    const headers = { Authorization: 'Bearer ' + (await issue()), 'A2A-Version': '1.0' }
    const proxy = await (await request.get(rpc + '.well-known/agent-card.json', { headers })).json()
    const [, rest, binary] = proxy.supportedInterfaces
    const Client = grpc.makeGenericClientConstructor(A2AService, 'A2AService')
    const conn = new Client(new URL(binary.url).host, grpc.credentials.createInsecure())
    client = conn
    const send = async (...values: string[]) => {
      const meta = new grpc.Metadata()
      for (const [k, v] of Object.entries({ ...headers, ...privateHeaders })) meta.set(k, v)
      for (const value of values) meta.add('traceparent', value)
      const input = SendMessageRequest.fromJSON({
        tenant: binary.tenant,
        message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: '开始' }] },
      })
      const reply = await new Promise<SendMessageResponse>((resolve, reject) =>
        conn.sendMessage(
          input,
          meta,
          (err: grpc.ServiceError | null, result: SendMessageResponse) =>
            err ? reject(err) : resolve(result),
        ),
      )
      expect(SendMessageResponse.toJSON(reply)).toMatchObject({ task })
    }
    await send(incoming)
    await send(incoming, incoming)
    endpoint.protocolBinding = 'GRPC'
    endpoint.url = 'http://127.0.0.1:5223/'
    await post(registry + '/' + id + '/sync')
    const get = async (traceparent?: string) => {
      const response = await request.get(rest.url + '/tasks/' + task.id, {
        headers: { ...headers, ...privateHeaders, ...(traceparent && { traceparent }) },
      })
      expect(await response.json()).toMatchObject(task)
    }
    await get(received[0])
    await get()
    await get(incoming.replace(parent, '0000000000000000'))
    expect(leaked).toBe(false)
    expect(received).toHaveLength(5)

    // 复用真实调用的追踪上下文和任务编号。网关只信任本次凭证。
    const { id: other } = await post(registry, { name: '旁观者' })
    const otherKey = await issue(registry + '/' + other + '/key')
    const replay = (token?: string) =>
      request.post(rpc, {
        headers: {
          'A2A-Version': '1.0',
          traceparent: received[2],
          ...(token && { Authorization: 'Bearer ' + token }),
        },
        data: { jsonrpc: '2.0', id: 1, method: 'GetTask', params: { id: task.id } },
      })
    expect((await replay()).status()).toBe(401)
    expect(await (await replay(otherKey)).json()).toMatchObject({ error: { code: -32001 } })
    expect(received).toHaveLength(5)

    const { items, total } = await (await request.get(base + '/invocations')).json()
    expect(total).toBe(received.length + 1)
    const spans = received.map((value) => value.split('-')[2])
    expect(new Set(spans).size).toBe(received.length)
    expect(spans).not.toContain(parent)
    const traces = received.map((value) => value.split('-')[1])
    expect(new Set(traces).size).toBe(4)
    for (const [i, value] of received.entries()) {
      expect(value).toMatch(/^00-(?!0{32})[a-f0-9]{32}-(?!0{16})[a-f0-9]{16}-0[01]$/)
      const parentSpanId = i === 0 ? parent : i === 2 ? spans[0] : null
      if (parentSpanId) expect(value).toBe(`00-${traceId}-${spans[i]}-01`)
      expect(items).toContainEqual(
        expect.objectContaining({
          caller: expect.stringMatching(/^user:/),
          clientBinding: i < 2 ? 'GRPC' : 'HTTP+JSON',
          upstreamBinding: i < 2 ? 'JSONRPC' : 'GRPC',
          status: 'OK',
          traceId: traces[i],
          spanId: spans[i],
          parentSpanId,
          parentInvocationId: null,
          forwardedAt: expect.any(String),
          firstResponseAt: expect.any(String),
          rpcCode: null,
        }),
      )
    }
    expect(items).toContainEqual(
      expect.objectContaining({
        caller: 'agent:' + other,
        status: 'ERROR',
        failure: 'REQUEST',
        method: 'GetTask',
        traceId,
        parentSpanId: spans[2],
        parentInvocationId: null,
        forwardedAt: null,
        firstResponseAt: null,
        rpcCode: -32001,
      }),
    )
    // 两空间收到同一上游任务，空间内重发给其他身份时拒绝冲突的归属。
    endpoint.protocolBinding = 'JSONRPC'
    endpoint.url = origin + '/rpc'
    await post(registry + '/' + id + '/sync')
    const second = { name: '追踪隔离二' }
    const { id: space2 } = await post('/api/spaces', second)
    const otherBase = '/api/spaces/' + space2
    try {
      const { id: target2 } = await post(otherBase + '/registry', { cardUrl: origin + '/card' })
      const submit = async (path: string, key: string) => {
        const response = await request.post(path, {
          headers: { ...headers, Authorization: 'Bearer ' + key, traceparent: incoming },
          data: {
            jsonrpc: '2.0',
            id: 2,
            method: 'SendMessage',
            params: {
              message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: '另一项' }] },
            },
          },
        })
        return response.json()
      }
      expect(await submit(rpc, otherKey)).toMatchObject({ error: { code: -32006 } })
      expect(
        await submit(
          '/spaces/' + space2 + '/agents/' + target2 + '/',
          await issue(otherBase + '/me/key'),
        ),
      ).toMatchObject({ result: { task } })
      expect(received).toHaveLength(7)
      const query = async (url: string): Promise<InvocationPage> => {
        const result = await request.get(url)
        expect(result.status()).toBe(200)
        const data = await result.text()
        for (const secret of [task.id, task.contextId, 'conversationId', 'rootInvocationId'])
          expect(data).not.toContain(secret)
        return JSON.parse(data)
      }
      const records = base + '/invocations'
      const inOther = await query(otherBase + '/invocations?traceId=' + traceId)
      expect(inOther).toMatchObject({ total: 1, items: [{ spaceId: space2, targetId: target2 }] })
      const sameTrace = await query(records + '?traceId=' + traceId + '&pageSize=2&order=asc')
      expect(sameTrace).toMatchObject({
        total: 4,
        items: [
          { spanId: spans[0], spaceId: space },
          { spanId: spans[2], spaceId: space },
        ],
      })
      const related = await query(records + '?relatedTo=' + sameTrace.items[0].id)
      expect(related.total).toBe(7)
      expect(
        related.items
          .filter((r) => r.sameTask)
          .map((r) => r.spanId)
          .sort(),
      ).toEqual([...spans].sort())
      expect(related.items.filter((r) => !r.sameTask)).toMatchObject([
        { caller: 'agent:' + other, status: 'ERROR', rpcCode: -32006 },
        { caller: 'agent:' + other, status: 'ERROR', rpcCode: -32001 },
      ])
      expect(related.items.every((r) => r.spaceId === space && !r.parentInvocationId)).toBe(true)
      expect((await request.get(records + '?relatedTo=' + inOther.items[0].id)).status()).toBe(404)
      expect((await request.get(records + '?traceId=' + '0'.repeat(32))).status()).toBe(400)
    } finally {
      await request.delete(otherBase, { headers: { 'X-Shunhua': 'web' }, data: second })
    }
  } finally {
    client?.close()
    http.close()
    http.closeAllConnections()
    server.forceShutdown()
    await dispose()
  }
})
