import { channel } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { json } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { formatSSEEvent, SendMessageRequest, StreamResponse } from '@a2a-js/sdk'
import { A2AService, type grpcService } from '@a2a-js/sdk/server/grpc'
import * as grpc from '@grpc/grpc-js'
import { expect, test, type PlaywrightWorkerArgs } from '@playwright/test'
import { gatewaySpace, sdkClient } from '../e2e/gateway-fixture.js'
import { testServer } from '../e2e/test-server.js'

const host = '127.0.0.1'
const ports = { http: 5292, grpc: 5293, fault: 5294 }
type Binding = keyof typeof ports
const origin = (key: Binding) => 'http://' + host + ':' + ports[key]
const card = (key: Binding) => origin(key === 'grpc' ? 'http' : key) + '/' + key + '-card'
const rpc = (key: Binding) => origin(key) + (key === 'grpc' ? '/' : '/rpc')
const bindings: Binding[] = ['http', 'grpc', 'fault']
const streamInput = (messageId: string) =>
  SendMessageRequest.fromJSON({
    message: { messageId, role: 'ROLE_USER', parts: [{ text: 'ping' }] },
  })
const result = (messageId: string) => ({
  message: { messageId, role: 'ROLE_AGENT', parts: [{ text: 'pong' }] },
})

function agents() {
  const held = new Set<ServerResponse>()
  const sockets = new Set<Socket>()
  const seen = { http: new Set<Socket>(), grpc: new Set<string>() }
  const received: Record<Binding, string[]> = { http: [], grpc: [], fault: [] }
  const incoming = channel('net.server.socket')
  const watch = (event: unknown) => {
    const { socket } = event as { socket: Socket }
    if (socket.localPort && Object.values(ports).includes(socket.localPort)) {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    }
  }
  const binary = new grpc.Server()
  binary.addService(A2AService, {
    sendStreamingMessage(call) {
      const id = call.request.message!.messageId
      seen.grpc.add(call.getPeer())
      received.grpc.push(id)
      call.write(StreamResponse.fromJSON(result(id)))
      call.end()
    },
  } satisfies Partial<ReturnType<typeof grpcService>>)
  const listeners = (['http', 'fault'] as const).map((binding) => {
    const server = createServer(async (req, res) => {
      if (req.method === 'OPTIONS') return res.writeHead(204).end()
      const target = bindings.find((key) => origin(binding) + req.url === card(key))
      if (target)
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            name: target,
            version: '1',
            description: '连接对照',
            supportedInterfaces: [
              {
                url: rpc(target),
                protocolBinding: target === 'grpc' ? 'GRPC' : 'JSONRPC',
                protocolVersion: '1.0',
              },
            ],
            capabilities: { streaming: true },
            defaultInputModes: ['text/plain'],
            defaultOutputModes: ['text/plain'],
            skills: [],
          }),
        )
      if (req.url !== '/rpc') return res.writeHead(404).end()
      const { id, params } = (await json(req)) as {
        id: string
        params: { message: { messageId: string } }
      }
      const key = params.message.messageId
      if (binding === 'http') seen.http.add(req.socket)
      received[binding].push(key)
      const event = (value: object) => formatSSEEvent({ jsonrpc: '2.0', id, result: value })
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      if (binding !== 'fault' || key === 'restored') return res.end(event(result(key)))
      held.add(res)
      res.once('close', () => held.delete(res))
      res.write(
        event({
          task: { id: key, contextId: 'ctx-' + key, status: { state: 'TASK_STATE_WORKING' } },
        }),
      )
    })
    return { server, binding }
  })
  return {
    held,
    sockets,
    seen,
    received,
    async start() {
      incoming.subscribe(watch)
      for (const { server, binding } of listeners)
        await once(server.listen(ports[binding], host), 'listening')
      await new Promise<void>((resolve, reject) =>
        binary.bindAsync(host + ':' + ports.grpc, grpc.ServerCredentials.createInsecure(), (err) =>
          err ? reject(err) : resolve(),
        ),
      )
    },
    close() {
      incoming.unsubscribe(watch)
      for (const { server } of listeners) {
        server.close()
        server.closeAllConnections()
      }
      binary.forceShutdown()
    },
  }
}

type Client = Awaited<ReturnType<typeof sdkClient>>
const round = (n: number) => Math.round(10 * n) / 10
const mib = (bytes: number) => round(bytes / 2 ** 20)
const concurrency = 2
const batchSize = 24
const reuseMs = 1200

// 客户端直至 SDK 解码首帧的耗时，包含网关鉴权、记录与转发。每个流必须完整结束。
async function firstFrame(client: Client, id: string) {
  const input = streamInput(id)
  const start = performance.now()
  const stream = client.sendMessageStream(input)
  const event = await stream.next()
  const elapsed = performance.now() - start
  const reply = event.value?.payload
  if (reply?.$case !== 'message' || reply.value.messageId !== id || !(await stream.next()).done)
    throw new Error('响应与请求不符')
  return elapsed
}

async function measure(
  client: Client,
  phase: string,
  binding: 'http' | 'grpc',
  peers: ReturnType<typeof agents>,
) {
  const results: number[] = []
  const received = peers.received[binding]
  const expected = Array.from({ length: batchSize }, (_, i) => phase + '-' + i)
  const previous = peers.seen[binding].size
  const offset = received.length
  for (let i = 0; i < batchSize; i += concurrency) {
    const batch = await Promise.allSettled(
      expected.slice(i, i + concurrency).map((id) => firstFrame(client, id)),
    )
    for (const item of batch) if (item.status === 'fulfilled') results.push(item.value)
  }
  results.sort((a, b) => a - b)
  const quantile = (p: number) =>
    results.length ? round(results[Math.ceil(results.length * p) - 1]) : null
  const ids = received.slice(offset).sort()
  return {
    requests: batchSize,
    success: results.length,
    errorRate: (batchSize - results.length) / batchSize,
    received: ids.length,
    exactlyOnce: JSON.stringify(ids) === JSON.stringify(expected.sort()),
    newConnections: peers.seen[binding].size - previous,
    firstFrameP50Ms: quantile(0.5),
    firstFrameP95Ms: quantile(0.95),
  }
}

async function run(playwright: PlaywrightWorkerArgs['playwright'], idleMs: number) {
  const peers = agents()
  const api = await testServer(playwright, {
    PORT: '3597',
    GRPC_PORT: '5597',
    NODE_OPTIONS: '--import=' + new URL('./resources.mjs', import.meta.url).href,
    GATEWAY_CONNECTION_IDLE_MS: String(idleMs),
    GATEWAY_CALLER_RPS: '500',
    GATEWAY_TARGET_RPS: '500',
    TRUSTED_AGENT_CARD_URLS: bindings.map(card).join(','),
    TRUSTED_AGENT_RPC_URLS: bindings.map(rpc).join(','),
  })
  const { request } = api
  let dispose: (() => Promise<void>) | undefined
  try {
    await peers.start()
    const space = await gatewaySpace(request, '连接基准')
    dispose = space.dispose
    const key = await space.issue()
    const register = async (binding: Binding) => {
      const { id } = await space.post(space.base + '/registry', { cardUrl: card(binding) })
      const endpoint = api.baseURL + '/spaces/' + space.space + '/agents/' + id + '/'
      return { client: await sdkClient(endpoint, key), id }
    }
    const http = await register('http')
    const grpc = await register('grpc')
    const fault = await register('fault')
    const running = async () =>
      (await (await request.get(space.base + '/invocations?status=RUNNING')).json()).total as number
    const snapshot = async () => {
      const response = await request.get('/api/health?sample')
      return JSON.parse(response.headers()['x-test-usage']) as {
        rss: number
        peak: number
        cpuUs: number
      }
    }

    for (let i = 0; i < 4; i++)
      await Promise.all([http, grpc].map(({ client }) => firstFrame(client, 'warm-' + i)))
    // 两种模式采用相同的预热后静置时长，避免把启动巡检算进其中一组。
    await delay(reuseMs + 300)
    await expect.poll(() => peers.sockets.size).toBe(0)
    const baseline = await snapshot()
    const phases = []
    for (const phase of ['before', 'during', 'after']) {
      const streams = []
      if (phase === 'during') {
        for (let i = 0; i < 4; i++) {
          const stream = fault.client.sendMessageStream(streamInput('hold-' + i))
          expect((await stream.next()).value?.payload?.$case).toBe('task')
          streams.push(stream)
        }
      }
      const inFlight = await running()
      const start = await snapshot()
      const [a, b] = await Promise.all([
        measure(http.client, phase, 'http', peers),
        measure(grpc.client, phase, 'grpc', peers),
      ])
      const end = await snapshot()
      phases.push({
        phase,
        http: a,
        grpc: b,
        inFlight,
        sockets: peers.sockets.size,
        cpuMs: round((end.cpuUs - start.cpuUs) / 1000),
        peakRssMiB: mib(end.peak),
        endRssMiB: mib(end.rss),
      })
      if (phase === 'during') {
        expect(peers.held.size).toBe(streams.length)
        for (const res of peers.held) res.destroy()
        const cuts = await Promise.allSettled(streams.map((stream) => stream.next()))
        expect(cuts.every((c) => c.status === 'rejected')).toBe(true)
        await expect.poll(running).toBe(0)
        const failed = await request.get(
          space.base + '/invocations?status=ERROR&targetId=' + fault.id,
        )
        const { items } = await failed.json()
        expect(items.map((i: { failure: string }) => i.failure)).toEqual(
          Array(streams.length).fill('CONNECTION'),
        )
        await space.post(space.base + '/agents/' + fault.id + '/check')
        await firstFrame(fault.client, 'restored')
      }
    }
    await delay(reuseMs + 300)
    await expect.poll(() => peers.sockets.size).toBe(0)
    expect(peers.received.fault).toEqual(['hold-0', 'hold-1', 'hold-2', 'hold-3', 'restored'])
    const idle = await snapshot()
    return {
      idleMs,
      phases,
      baselineRssMiB: mib(baseline.rss),
      idleRssMiB: mib(idle.rss),
      idleSockets: peers.sockets.size,
      idleInFlight: await running(),
      faultReceipts: peers.received.fault.length,
    }
  } finally {
    peers.close()
    try {
      await dispose?.()
    } finally {
      await api.close()
    }
  }
}

test('同负载比较连接、首帧、资源和故障恢复', async ({ playwright }, info) => {
  test.setTimeout(120000)
  const modes = []
  for (const idleMs of [0, reuseMs]) modes.push(await run(playwright, idleMs))
  const report = {
    node: process.version,
    platform: process.platform,
    concurrencyPerBinding: concurrency,
    modes,
  }
  writeFileSync(info.outputPath('connections.json'), JSON.stringify(report, null, 2), 'utf8')
  for (const mode of modes) {
    expect(mode.phases.map((p) => p.inFlight)).toEqual([0, 4, 0])
    expect(mode.idleInFlight).toBe(0)
    for (const b of ['http', 'grpc'] as const) {
      for (const phase of mode.phases) {
        expect(phase[b].errorRate).toBe(0)
        expect(phase[b].exactlyOnce).toBe(true)
      }
      const total = mode.phases.reduce((n, p) => n + p[b].newConnections, 0)
      if (mode.idleMs === 0) expect(total).toBe(batchSize * 3)
      else expect(total).toBeLessThan(batchSize * 3)
    }
  }
})
