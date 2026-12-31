import { once } from 'node:events'
import { createServer as httpServer } from 'node:http'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { channel } from 'node:diagnostics_channel'
import { Task } from '@a2a-js/sdk'
import { A2AService, type grpcService } from '@a2a-js/sdk/server/grpc'
import * as grpc from '@grpc/grpc-js'
import { expect, test, vi } from 'vitest'
import { connect } from '../src/download.js'
import { grpcResult } from '../src/grpc.js'

test('同一地址上的卡片和探测请求不携带业务追踪头', async () => {
  const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
  const received: [string | undefined, string[] | undefined][] = []
  const server = httpServer((req, res) => {
    received.push([req.method, req.headersDistinct.traceparent])
    req.resume()
    res.end()
  }).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const url = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
    vi.stubEnv('TRUSTED_AGENT_CARD_URLS', url.href)
    vi.stubEnv('TRUSTED_AGENT_RPC_URLS', url.href)
    const signal = AbortSignal.timeout(3000)
    const requests = [
      { traceparent, body: '{}' },
      { traceparent, card: true },
      { traceparent, probe: true },
    ] as const
    for (const options of requests) (await connect(url, signal, options)).resume()
    expect(received).toEqual([
      ['POST', [traceparent]],
      ['GET', undefined],
      ['OPTIONS', undefined],
    ])
  } finally {
    server.close()
    vi.unstubAllEnvs()
  }
})

test.each(['HTTPS', 'gRPC', 'gRPC TLS'])(
  '%s 只有 TCP 接通时不报告就绪，中止释放未完成的握手',
  async (protocol) => {
    const abort = new AbortController()
    const connected = vi.fn()
    const sockets = new Set<Socket>()
    const server = createServer((socket) => {
      sockets.add(socket)
      socket.on('error', () => {})
      socket.once('close', () => sockets.delete(socket))
      // 等到 TLS ClientHello 或 HTTP/2 前言抵达，模拟一直不给握手应答的上游。
      socket.once('data', () => abort.abort())
    }).listen(0, '127.0.0.1')
    try {
      await once(server, 'listening')
      const { port } = server.address() as AddressInfo
      const url = new URL((protocol === 'gRPC' ? 'http' : 'https') + '://localhost:' + port)
      vi.stubEnv('TRUSTED_AGENT_LOOPBACK_HOSTS', 'localhost')
      vi.stubEnv('TRUSTED_AGENT_RPC_URLS', url.href)
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(3000)])
      const request =
        protocol === 'HTTPS'
          ? connect(url, signal, { body: '{}', connected })
          : grpcResult(url, 'GetTask', { id: 'task' }, { signal, connected })
      await expect(request).rejects.toMatchObject({ name: 'AbortError' })
      expect(abort.signal.aborted).toBe(true)
      expect(connected).not.toHaveBeenCalled()
      await vi.waitFor(() => expect(sockets.size).toBe(0))
    } finally {
      for (const socket of sockets) socket.destroy()
      server.close()
      vi.unstubAllEnvs()
    }
  },
)

test('取消未就绪的 gRPC 拨号不打断另一条已就绪的调用，握手监听随之释放', async () => {
  const sockets = channel('net.client.socket')
  const subscribed = sockets.hasSubscribers
  const blocked = createServer().listen(0, '127.0.0.1')
  const abort = new AbortController()
  const server = new grpc.Server()
  const order: string[] = []
  server.addService(A2AService, {
    getTask(call, done) {
      order.push('request')
      abort.abort()
      done(
        null,
        Task.fromJSON({
          id: call.request.id,
          contextId: 'context',
          status: { state: 'TASK_STATE_WORKING' },
        }),
      )
    },
  } satisfies Partial<ReturnType<typeof grpcService>>)
  let socket: Socket | undefined
  try {
    await once(blocked, 'listening')
    const port = await new Promise<number>((resolve, reject) =>
      server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, port) =>
        err ? reject(err) : resolve(port),
      ),
    )
    const slow = new URL('http://127.0.0.1:' + (blocked.address() as AddressInfo).port)
    const fast = new URL('http://127.0.0.1:' + port)
    vi.stubEnv('TRUSTED_AGENT_RPC_URLS', [slow.href, fast.href].join(','))
    const signal = AbortSignal.timeout(3000)
    const incoming = once(blocked, 'connection', { signal })
    const waiting = expect(
      grpcResult(
        slow,
        'GetTask',
        { id: 'slow' },
        {
          signal: AbortSignal.any([signal, abort.signal]),
          connected: () => order.push('unexpected'),
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    const [peer] = await incoming
    socket = peer
    const closed = once(peer, 'close', { signal })
    peer.resume()
    await expect(
      grpcResult(
        fast,
        'GetTask',
        { id: 'fast' },
        {
          signal,
          connected: () => order.push('connected'),
        },
      ),
    ).resolves.toMatchObject({ id: 'fast' })
    await Promise.all([closed, waiting])
    expect(order).toEqual(['connected', 'request'])
    expect(sockets.hasSubscribers).toBe(subscribed)
  } finally {
    abort.abort()
    socket?.destroy()
    blocked.close()
    server.forceShutdown()
    vi.unstubAllEnvs()
  }
})
