import { once } from 'node:events'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import { expect, test } from '@playwright/test'
import { ClientFactory } from '@a2a-js/sdk/client'
import { GrpcTransportFactory } from '@a2a-js/sdk/client/grpc'
import {
  formatSSEEvent,
  formatSSEErrorEvent,
  SendMessageRequest,
  StreamResponse,
  GetTaskRequest,
} from '@a2a-js/sdk'
import {
  ContentTypeNotSupportedError,
  InvalidAgentResponseError,
  TaskNotFoundError,
} from '@a2a-js/sdk/errors'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'

const origin = 'http://127.0.0.1:5216'
const card = {
  name: '流式边界',
  description: '验证流式响应与故障',
  version: '1',
  supportedInterfaces: [
    { protocolBinding: 'JSONRPC', protocolVersion: '1.0', url: origin + '/rpc' },
  ],
  capabilities: { streaming: true },
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  skills: [],
}
const params = (messageId: string) =>
  SendMessageRequest.fromJSON({
    message: { role: 'ROLE_USER', messageId, parts: [{ text: 'test' }] },
  })

test('流式首帧、异常收尾和慢消费者在上游与网关之间逐项核对', async ({ request, baseURL }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(60000)
  const { base, space, post, issue, dispose } = await gatewaySpace(request, '流式边界')
  const received: string[] = []
  const closed = new Set<string>()
  const cut = Promise.withResolvers<void>()
  const busy = Promise.withResolvers<void>()
  const blocked = Promise.withResolvers<void>()
  const exhausted = Promise.withResolvers<void>()
  const slow = new AbortController()
  const upstream = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') return res.end(JSON.stringify(card))
    const { id, params } = (await json(req)) as {
      id: number
      params: { message: { messageId: string } }
    }
    const mode = params.message?.messageId ?? 'unexpected'
    received.push(mode)
    res.once('close', () => closed.add(mode))
    const task = { id: mode, contextId: 'ctx-' + mode, status: { state: 'TASK_STATE_WORKING' } }
    const ids = { taskId: mode, contextId: task.contextId }
    const error = { jsonrpc: '2.0', id, error: { code: -32005, message: 'private.invalid' } }
    const packet = (result: object) => formatSSEEvent({ jsonrpc: '2.0', id, result })
    if (mode.startsWith('before')) return res.end(JSON.stringify(error))
    res.setHeader('Content-Type', 'text/event-stream')
    if (mode === 'invalid')
      return res.end(packet({ statusUpdate: { ...ids, status: task.status } }))
    if (mode === 'message') {
      res.write(
        packet({
          message: { ...ids, role: 'ROLE_AGENT', messageId: 'only', parts: [{ text: 'ok' }] },
        }),
      )
      return
    }
    res.write(packet({ task }))
    if (mode.startsWith('after')) return res.end(formatSSEErrorEvent(error))
    if (mode === 'cut') {
      await cut.promise
      return res.destroy()
    }
    if (mode === 'terminal') {
      res.write(packet({ statusUpdate: { ...ids, status: { state: 'TASK_STATE_COMPLETED' } } }))
      return
    }
    if (mode === 'slow') {
      const stop = new AbortController()
      res.once('close', () => stop.abort())
      const artifact = { artifactId: 'a', parts: [{ text: 'a'.repeat(128 * 1024) }] }
      const data = packet({ artifactUpdate: { ...ids, artifact, append: true } })
      res.write(packet({ artifactUpdate: { ...ids, artifact } }))
      await busy.promise
      for (let i = 0; i < 256 && !stop.signal.aborted; i++) {
        if (!res.write(data)) {
          const timer = setTimeout(() => blocked.resolve(), 200)
          await once(res, 'drain', { signal: stop.signal }).catch(() => undefined)
          clearTimeout(timer)
        }
      }
      if (!stop.signal.aborted) exhausted.resolve()
    }
    res.end()
  }).listen(5216, '127.0.0.1')
  await once(upstream, 'listening')
  try {
    const { id } = await post(base + '/registry', { cardUrl: origin + '/card' })
    const key = await issue()
    const url = baseURL + '/spaces/' + space + '/agents/' + id + '/'
    const client = await sdkClient(url, key)
    const rest = await sdkClient(url, key, true)
    // JS SDK 1.3.0 的工厂将 url 原样交给 grpc-js，后者使用 host:port 作为拨号地址。
    const card = await client.getAgentCard()
    const rpc = card.supportedInterfaces.find((item) => item.protocolBinding === 'GRPC')!
    const target = new URL(rpc.url)
    expect(target.hostname).toBe('127.0.0.1')
    const grpc = await new ClientFactory({
      transports: [new GrpcTransportFactory()],
    }).createFromAgentCard({ ...card, supportedInterfaces: [{ ...rpc, url: target.host }] })
    for (const [type, api] of [
      ['json', client],
      ['rest', rest],
      ['grpc', grpc],
    ] as const) {
      const options =
        type === 'grpc' ? { serviceParameters: { authorization: 'Bearer ' + key } } : undefined
      const before = api.sendMessageStream(params('before-' + type), options)
      await expect(before.next()).rejects.toBeInstanceOf(ContentTypeNotSupportedError)
      const after = api.sendMessageStream(params('after-' + type), options)
      expect((await after.next()).value?.payload?.$case).toBe('task')
      const failure = await after.next().catch((err: unknown) => err)
      expect(failure).toBeInstanceOf(Error)
      expect(String(failure)).not.toContain('private.invalid')
      expect(type === 'json' ? (failure as Error).cause : failure).toBeInstanceOf(
        ContentTypeNotSupportedError,
      )
    }
    await expect(client.sendMessageStream(params('invalid')).next()).rejects.toBeInstanceOf(
      InvalidAgentResponseError,
    )
    const single = client.sendMessageStream(params('message'))
    expect((await single.next()).value?.payload?.$case).toBe('message')
    expect((await single.next()).done).toBe(true)
    for (const id of ['invalid', 'message'])
      await expect(client.getTask(GetTaskRequest.fromJSON({ id }))).rejects.toBeInstanceOf(
        TaskNotFoundError,
      )
    const broken = client.sendMessageStream(params('cut'))
    expect((await broken.next()).value?.payload?.$case).toBe('task')
    cut.resolve()
    await expect(broken.next()).rejects.toMatchObject({
      cause: expect.any(InvalidAgentResponseError),
    })

    // 下游只读首帧。等流量真正压住上游，再并发检查正常请求和断开回收。
    const paused = await fetch(url, {
      method: 'POST',
      signal: slow.signal,
      headers: {
        'Content-Type': 'application/json',
        'A2A-Version': '1.0',
        Authorization: 'Bearer ' + key,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 0,
        method: 'SendStreamingMessage',
        params: SendMessageRequest.toJSON(params('slow')),
      }),
    })
    const reader = paused.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('"slow"')
    busy.resolve()
    expect(
      await Promise.race([
        blocked.promise.then(() => 'blocked'),
        exhausted.promise.then(() => 'unbounded'),
      ]),
    ).toBe('blocked')
    for (const mode of ['terminal', 'eof']) {
      const frames = []
      for await (const frame of client.sendMessageStream(params(mode)))
        frames.push(StreamResponse.toJSON(frame))
      expect(frames).toHaveLength(mode === 'terminal' ? 2 : 1)
    }
    slow.abort()
    await reader.cancel().catch(() => undefined)
    await expect
      .poll(() => ['message', 'terminal', 'slow'].every((id) => closed.has(id)))
      .toBe(true)
    const records = async () => (await (await request.get(base + '/invocations')).json()).items
    await expect.poll(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'DISCONNECTED', taskState: 'TASK_STATE_WORKING' }),
        expect.objectContaining({ status: 'OK', taskState: 'TASK_STATE_WORKING' }),
        expect.objectContaining({ status: 'OK', taskState: 'TASK_STATE_COMPLETED' }),
        expect.objectContaining({
          status: 'ERROR',
          failure: 'CONNECTION',
          taskState: 'TASK_STATE_WORKING',
        }),
      ]),
    )
    expect(received).toEqual([
      'before-json',
      'after-json',
      'before-rest',
      'after-rest',
      'before-grpc',
      'after-grpc',
      'invalid',
      'message',
      'cut',
      'slow',
      'terminal',
      'eof',
    ])
  } finally {
    cut.resolve()
    busy.resolve()
    slow.abort()
    upstream.close()
    upstream.closeAllConnections()
    await dispose()
  }
})
