import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { Message } from '@a2a-js/sdk'
import { collaborators, content, trace } from './collaboration.ts'

const space = randomUUID()
const base = 'http://api:3000/spaces/' + space + '/agents'
const peers = Array.from({ length: 4 }, () => randomUUID())
const agents = peers.map((id) => ({
  space,
  id,
  peers,
  key: randomUUID(),
  token: randomUUID(),
  link: randomUUID(),
  traceparent: `00-${randomBytes(16).toString('hex')}-${randomBytes(8).toString('hex')}-01`,
}))
const [a, b, c, d] = agents
const entries = agents.map(({ id }) => ({
  id,
  name: '助手' + id,
  description: '研究',
  defaultInputModes: ['text/plain', 'application/json'],
  gatewayCardUrl: base + '/' + id + '/.well-known/agent-card.json',
}))
type Request = {
  method: string
  id: string
  params: { message: unknown; id: string }
}

// 保留真实 SDK 的卡片解析、JSON-RPC 请求和 SSE 处理。只替换网络。
function gateway(
  t: TestContext,
  handle: (
    request: Request,
    target: typeof a,
    link: string | null,
    signal: AbortSignal,
  ) => Promise<Response>,
) {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    const caller = agents.find((item) => headers.get('authorization') === 'Bearer ' + item.key)
    assert.ok(caller)
    const link = headers.get('X-Shunhua-Parent-Link')
    if (url === base) {
      assert.equal(link, null)
      assert.equal(headers.get('traceparent'), null)
      return Response.json(entries)
    }
    const target = agents.find((item) => url.startsWith(base + '/' + item.id + '/'))
    assert.ok(target)
    const rpc = base + '/' + target.id + '/'
    if (url === rpc + '.well-known/agent-card.json') {
      assert.equal(link, null)
      assert.equal(headers.get('traceparent'), null)
      return Response.json({
        name: '专家',
        description: '研究',
        version: '1.0.0',
        supportedInterfaces: [{ url: rpc, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }],
        capabilities: { streaming: true },
        defaultInputModes: ['text/plain', 'application/json'],
        defaultOutputModes: ['text/plain'],
        skills: [],
      })
    }
    assert.equal(url, rpc)
    assert.equal(link, caller.link)
    assert.equal(headers.get('traceparent'), caller.traceparent)
    const body = String(init.body)
    assert.ok(!body.includes(caller.key) && !body.includes(caller.link))
    assert.ok(!body.includes(caller.traceparent))
    return handle(JSON.parse(body), target, link, init.signal!)
  })
}

const event = (id: string, result: object) =>
  'data: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n'
const stream = { headers: { 'Content-Type': 'text/event-stream' } }
const start = (id: string, taskId: string) =>
  event(id, { task: { id: taskId, contextId: taskId, status: { state: 'TASK_STATE_WORKING' } } })

test('往返中已有未决委托时先交付，服务拒绝后不换种说法反复提交', async (t) => {
  const first = trace(a.id, '统计计算')
  const back = trace(a.id, '复核数据', trace(b.id, '审核方法', first))
  const team = collaborators(a, back, new AbortController().signal, new Map(), () => {}, {
    messageId: randomUUID(),
    link: a.link,
    traceparent: a.traceparent,
  })
  const sent: string[] = []
  gateway(t, async ({ id }, target) => {
    sent.push(target.id)
    const task = {
      id: randomUUID(),
      contextId: randomUUID(),
      status: { state: 'TASK_STATE_REJECTED' },
    }
    return new Response(event(id, { task }), stream)
  })
  assert.match(String(await team.consult(b.id, '请再审核方法')), /仍在等待/)
  assert.match(String(await team.consult(c.id, '其他问题')), /REJECTED/)
  assert.match(String(await team.consult(c.id, '换个说法')), /已拒绝/)
  assert.deepEqual(sent, [c.id])
})

test('同一提交三路并发，分支可继续多级问询、回访和返修，所有回执均能追溯', async (t) => {
  const first = trace(a.id, '写报告')
  const root = { messageId: randomUUID(), link: a.link, traceparent: a.traceparent }
  const team = collaborators(a, first, new AbortController().signal, new Map(), () => {}, root)
  const seen: string[] = []
  const active = new Set<string>()
  const ready = Promise.withResolvers<void>()
  gateway(t, async ({ method, params, id }, target, _link, signal) => {
    assert.equal(method, 'SendStreamingMessage')
    const { parts, metadata, messageId } = Message.fromJSON(params.message)
    const question = content(parts)
    const route = trace(target.id, question, metadata?.researchLab)
    assert.equal(route.deadline, first.deadline)
    if (route.path.length === 2 && question !== '模拟失败' && parts.length === 1) {
      active.add(target.id)
      if (active.size === 3) ready.resolve()
      await ready.promise
    }
    seen.push(messageId)
    const local = collaborators(target, route, signal, new Map(), () => {}, {
      messageId,
      link: target.link,
      traceparent: target.traceparent,
    })
    if (question === '查证') {
      await Promise.all([local.consult(c.id, '核查数字'), local.consult(d.id, '核查结论')])
    }
    if (question === '核查结论') await local.consult(a.id, '请补充测量条件')
    if (question.startsWith('返修')) {
      assert.equal(parts[1].content?.$case, 'data')
      assert.deepEqual(parts[1].content?.value.data, { x: [1, 2], y: [4, 5] })
      assert.equal(parts[1].content?.value.work[0].text, '成果查证')
    }
    const taskId = randomUUID()
    const failed = question === '模拟失败'
    const artifact = {
      artifactId: randomUUID(),
      parts: [{ text: '成果' + question }],
      metadata: { calls: [...local.calls, { ...local.calls[0], parentMessageId: randomUUID() }] },
    }
    return new Response(
      start(id, taskId) +
        (failed ? '' : event(id, { artifactUpdate: { taskId, artifact, lastChunk: true } })) +
        event(id, {
          statusUpdate: {
            taskId,
            status: {
              state: failed ? 'TASK_STATE_FAILED' : 'TASK_STATE_COMPLETED',
            },
          },
        }),
      stream,
    )
  })
  const [answer] = await Promise.all([
    team.consult(b.id, '查证'),
    team.consult(c.id, '统计'),
    team.consult(d.id, '翻译'),
  ])
  assert.ok(typeof answer !== 'string')
  assert.equal(answer.output, '成果查证')
  await team.consult(b.id, '返修', [answer.resultId], { x: [1, 2], y: [4, 5] })
  assert.match(String(await team.consult(b.id, '模拟失败')), /TASK_STATE_FAILED/)
  assert.equal(team.calls.length, 8)
  assert.deepEqual(team.calls.map((call) => call.messageId).sort(), seen.sort())
  const parents = new Map<string, string>([[root.messageId, a.id]])
  for (const call of team.calls) {
    assert.ok(call.taskId)
    assert.equal(parents.get(call.parentMessageId), call.caller)
    parents.set(call.messageId, call.target)
  }
  assert.equal(team.calls.at(-1)?.state, 'TASK_STATE_FAILED')
})

test('取消发送到已取得任务号的每个并发分支，沿用各自父调用关联', async (t) => {
  const abort = new AbortController()
  const team = collaborators(a, trace(a.id, '提问'), abort.signal, new Map(), () => {}, {
    messageId: randomUUID(),
    link: a.link,
    traceparent: a.traceparent,
  })
  const running = new Map<string, string>()
  const canceled = new Map<string, string>()
  gateway(t, async ({ method, id, params }, target, _link, signal) => {
    if (method === 'CancelTask') {
      assert.equal(signal.aborted, false)
      canceled.set(target.id, params.id)
      return Response.json({
        jsonrpc: '2.0',
        id,
        result: { id: params.id, status: { state: 'TASK_STATE_CANCELED' } },
      })
    }
    const taskId = randomUUID()
    running.set(target.id, taskId)
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(start(id, taskId)))
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
          if (running.size === 2) setImmediate(() => abort.abort())
        },
      }),
      stream,
    )
  })
  await Promise.allSettled([team.consult(b.id, '查证'), team.consult(c.id, '统计')])
  assert.equal(running.size, 2)
  assert.deepEqual(canceled, running)
  assert.ok(team.calls.every((call) => call.state !== 'TASK_STATE_COMPLETED'))
})
