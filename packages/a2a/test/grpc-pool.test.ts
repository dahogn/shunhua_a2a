import { channel } from 'node:diagnostics_channel'
import { lookup } from 'node:dns/promises'
import { getEventListeners, once } from 'node:events'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { StreamResponse, Task } from '@a2a-js/sdk'
import { A2AService, type grpcService } from '@a2a-js/sdk/server/grpc'
import * as grpc from '@grpc/grpc-js'
import { expect, onTestFinished, test, vi } from 'vitest'
import { checkGrpc, closeGrpcConnections, grpcResult, grpcResults } from '../src/grpc.js'

vi.mock('node:dns/promises', { spy: true })

const task = (id: string) => ({ id, contextId: 'context', status: { state: 'TASK_STATE_WORKING' } })
const parent = (id: string) => '00-' + id.repeat(32) + '-00f067aa0ba902b7-01'
const pool = { key: 'target/1', idleMs: 3000 }

async function agent(handshake: Promise<void> | null = Promise.resolve()) {
  const server = new grpc.Server()
  const sockets = new Set<Socket>()
  const received: string[] = []
  const counts = { connections: 0, mismatches: 0 }
  const cancelled: string[] = []
  server.addService(A2AService, {
    getTask(call, done) {
      const { id } = call.request
      received.push(id)
      if (
        call.metadata.get('authorization').join(',') !== 'Bearer ' + id ||
        call.metadata.get('traceparent').join(',') !== parent(id)
      )
        counts.mismatches++
      if (id === 'f') {
        for (const socket of sockets) socket.destroy()
        return
      }
      done(null, Task.fromJSON(task(id)))
    },
    subscribeToTask(call) {
      received.push(call.request.id)
      call.once('cancelled', () => cancelled.push(call.request.id))
      call.write(StreamResponse.fromJSON({ task: task(call.request.id) }))
    },
  } satisfies Partial<ReturnType<typeof grpcService>>)
  const injector = server.createConnectionInjector(grpc.ServerCredentials.createInsecure())
  const listener = createServer((socket) => {
    counts.connections++
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    if (handshake) void handshake.then(() => injector.injectConnection(socket))
    else socket.resume()
  }).listen(0, '127.0.0.1')
  onTestFinished(() => {
    closeGrpcConnections()
    for (const socket of sockets) socket.destroy()
    listener.close()
    server.forceShutdown()
    vi.unstubAllEnvs()
  })
  await once(listener, 'listening')
  const url = new URL('http://127.0.0.1:' + (listener.address() as AddressInfo).port)
  const alias = new URL(url.href.replace('127.0.0.1', 'localhost'))
  vi.stubEnv('TRUSTED_AGENT_RPC_URLS', [url.href, alias.href].join(','))
  vi.stubEnv('TRUSTED_AGENT_LOOPBACK_HOSTS', 'localhost')
  const signal = AbortSignal.timeout(3000)
  const get = (id: string, reuse = pool, abort = signal, target = url) =>
    grpcResult(
      target,
      'GetTask',
      { id },
      {
        signal: abort,
        auth: { headers: { Authorization: 'Bearer ' + id } },
        traceparent: parent(id),
        pool: reuse,
      },
    )
  return { url, alias, signal, get, sockets, counts, received, cancelled }
}

test('并发首次建连共享已核准的拨号，取消一个等待者不影响其他 RPC', async () => {
  const handshake = Promise.withResolvers<void>()
  const { get, counts, received, sockets } = await agent(handshake.promise)
  const stop = new AbortController()
  const cancelled = expect(get('a', pool, stop.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  const remaining = Promise.all([get('b'), get('c')])
  await vi.waitFor(() => expect(sockets.size).toBe(1))
  stop.abort()
  await cancelled
  handshake.resolve()
  await expect(remaining).resolves.toMatchObject([{ id: 'b' }, { id: 'c' }])
  expect(received.sort()).toEqual(['b', 'c'])
  expect(counts).toEqual({ connections: 1, mismatches: 0 })
  closeGrpcConnections()
  await vi.waitFor(() => expect(sockets.size).toBe(0))
})

test('共享连接在流式 RPC 期间保持活跃，取消一条流后其他 RPC 正常，空闲后回收', async () => {
  const { url, get, counts, sockets, cancelled, signal } = await agent()
  const reuse = { ...pool, idleMs: 100 }
  const streams = ['one', 'two', 'three'].map((id) => {
    const stop = new AbortController()
    const abort = AbortSignal.any([signal, stop.signal])
    const rpc = grpcResults(url, 'SubscribeToTask', { id }, { pool: reuse, signal: abort })
    return { id, rpc, stop, abort }
  })
  await Promise.all(
    streams.map(({ rpc, id }) =>
      expect(rpc.next()).resolves.toMatchObject({ value: { task: { id } } }),
    ),
  )
  await streams[0].rpc.return(undefined)
  await get('a', reuse)
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(sockets.size).toBe(1)
  expect(cancelled).toEqual(['one'])
  await Promise.all(
    streams.slice(1).map(({ rpc, stop }) => {
      const pending = expect(rpc.next()).rejects.toThrow()
      stop.abort()
      return pending
    }),
  )
  await get('b', reuse)
  expect(counts).toEqual({ connections: 1, mismatches: 0 })
  await vi.waitFor(() => expect(sockets.size).toBe(0))
  expect(cancelled.sort()).toEqual(['one', 'three', 'two'])
  for (const { abort } of streams) expect(getEventListeners(abort, 'abort')).toHaveLength(0)
})

test('策略收紧立即拒绝，目标版本与完整 URL 隔离，健康检查和禁用复用独立建连', async () => {
  const { url, alias, get, counts, received, signal, sockets } = await agent()
  await get('a')
  await get('b', pool, signal, alias)
  await get('c', { ...pool, key: 'target/2' })
  await get('d', { ...pool, idleMs: 0 })
  await checkGrpc(url)
  vi.mocked(lookup).mockRejectedValueOnce(Object.assign(new Error(), { code: 'ENOTFOUND' }))
  await expect(get('a')).rejects.toMatchObject({ code: 'ENOTFOUND' })
  await get('e')
  vi.stubEnv('TRUSTED_AGENT_RPC_URLS', '')
  await expect(get('a')).rejects.toMatchObject({ reason: 'POLICY' })
  expect(received).toEqual(['a', 'b', 'c', 'd', 'e'])
  expect(counts).toEqual({ connections: 5, mismatches: 0 })
  await vi.waitFor(() => expect(sockets.size).toBe(3))
})

test('上游收件后断开，网关不重投，后续请求使用新连接', async () => {
  const { get, counts, received, sockets } = await agent()
  await get('a')
  await expect(get('f')).rejects.toThrow()
  await vi.waitFor(() => expect(sockets.size).toBe(0))
  await get('b')
  expect(received).toEqual(['a', 'f', 'b'])
  expect(counts.connections).toBe(2)
})

test.each(['全部中止', '关闭网关'])('%s时回收卡在握手阶段的共享连接和监听器', async (action) => {
  const clientSockets = channel('net.client.socket')
  const listeners = clientSockets.hasSubscribers
  const { get, sockets, received } = await agent(null)
  const stop = new AbortController()
  const cancelled = ['a', 'b'].map((id) =>
    expect(get(id, pool, stop.signal)).rejects.toMatchObject({ name: 'AbortError' }),
  )
  await vi.waitFor(() => expect(sockets.size).toBe(1))
  if (action === '全部中止') stop.abort()
  else closeGrpcConnections()
  await Promise.all(cancelled)
  await vi.waitFor(() => expect(sockets.size).toBe(0))
  expect(clientSockets.hasSubscribers).toBe(listeners)
  expect(getEventListeners(stop.signal, 'abort')).toHaveLength(0)
  expect(received).toEqual([])
})
