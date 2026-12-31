import { expect, test, vi } from 'vitest'
import { Part } from '@a2a-js/sdk'
import { diagnostics, englishMessages } from '@shunhua/contracts'
import { changeLanguage } from '../../i18n'
import {
  disconnected,
  empty,
  isStream,
  messageRequest,
  pending,
  receive,
  replyContent,
  responses,
  ProtocolError,
  taskRequest,
} from './protocol'

const parts = [Part.fromJSON({ text: '开始' })]
const { rpc } = messageRequest(parts, true, empty)
const frame = (result: unknown, id: string = rpc.id) =>
  JSON.stringify({ jsonrpc: '2.0', id, result })
const ids = { taskId: 't', contextId: 'c' }

test('只有匹配本次请求的首个错误可以确认未投递，普通断流不能恢复草稿', async () => {
  const failure = { code: -32006, message: diagnostics.CONNECTION }
  const packet = (id: string, data?: object) =>
    JSON.stringify({ jsonrpc: '2.0', id, error: { ...failure, data } })
  const evidence = { delivery: 'not_forwarded' }
  const first = packet(rpc.id, evidence)
  try {
    expect(() => receive(empty, rpc, first, true)).toThrow('消息未投递')
    expect(() => receive(empty, rpc, packet(rpc.id), true)).toThrow('A2A 错误')
    expect(() => receive(empty, rpc, first, false)).toThrow('A2A 错误')
    expect(() => receive(empty, rpc, packet('other', evidence), true)).toThrow('响应与请求不匹配')
    await changeLanguage('en')
    expect(() => receive(empty, rpc, first, true)).toThrow('Message not forwarded')
  } finally {
    await changeLanguage('zh-CN')
  }
})

test('首帧前的网关错误保留调用编号、原始报文与可随界面切换的诊断', async () => {
  const path = 'spaces/s/agents/a'
  const attached = vi.fn()
  const timeout = diagnostics.FIRST_FRAME_TIMEOUT
  const frame = JSON.stringify({
    jsonrpc: '2.0',
    id: rpc.id,
    error: { code: -32000, message: timeout },
  })
  const mock = vi.fn(
    async () =>
      new Response(frame, {
        status: 504,
        headers: {
          'Content-Type': 'application/json',
          'X-Shunhua-Conversation-Id': 'chat',
          'X-Shunhua-Invocation-Id': 'call',
        },
      }),
  )
  vi.stubGlobal('fetch', mock)
  try {
    await changeLanguage('en')
    const result = await responses(path, rpc, new AbortController().signal, { attached }).next()
    expect(result.value).toBe(frame)
    expect(attached).toHaveBeenCalledWith('chat', 'call')
    const failure = new ProtocolError(-32000, timeout)
    expect(failure.message).toContain(englishMessages[timeout])
    expect(() => receive(empty, rpc, frame)).toThrow(englishMessages[timeout])
    await changeLanguage('zh-CN')
    expect(failure.message).toContain(timeout)
    expect(new ProtocolError(-32000, '服务自定义说明').message).toContain('服务自定义说明')
    const wrongId = { ...rpc, id: crypto.randomUUID() }
    await expect(
      responses(path, wrongId, new AbortController().signal, { attached }).next(),
    ).rejects.toThrow('请求失败')
    expect(attached).toHaveBeenCalledTimes(1)
  } finally {
    await changeLanguage('zh-CN')
    vi.unstubAllGlobals()
  }
})

test('普通或流式直接回复只保留上下文，认证中断允许查询但不能当作补充输入', () => {
  const message = { messageId: 'm', role: 'ROLE_AGENT', contextId: 'c', parts: [{ data: false }] }
  for (const stream of [true, false]) {
    const { rpc: request } = messageRequest(parts, stream, empty)
    const direct = receive(empty, request, frame({ message }, request.id), true)
    expect(direct.messages[0].parts[0].content).toEqual({ $case: 'data', value: false })
    expect(replyContent(direct)).toEqual({ updates: [], messages: direct.messages })
    expect(direct.contextId).toBe('c')
    expect(pending(direct)).toBe(false)
    const task = { id: 't', contextId: 'c', status: { state: 'TASK_STATE_AUTH_REQUIRED' } }
    const blocked = receive(empty, request, frame({ task }, request.id), true)
    expect(pending(blocked)).toBe(true)
    expect(messageRequest(parts, stream, blocked).rpc.params).not.toHaveProperty('message.taskId')
  }
})

test('补充输入沿用任务，完成后新消息只沿用上下文', () => {
  const waiting = receive(
    empty,
    rpc,
    frame({
      statusUpdate: { ...ids, status: { state: 'TASK_STATE_INPUT_REQUIRED' } },
    }),
  )
  const request = messageRequest(parts, false, waiting)
  expect(request.rpc.params).toMatchObject({ message: ids })
  expect(request.rpc.params).not.toHaveProperty('configuration')
  expect(request.message.parts).toBe(parts)
  const query = taskRequest('t')
  const done = receive(
    waiting,
    query,
    frame(
      {
        id: 't',
        contextId: 'c',
        status: { state: 'TASK_STATE_COMPLETED' },
        artifacts: [
          { artifactId: 'a', parts: [{ data: { count: 1 } }, { raw: 'YQ==', filename: 'a.txt' }] },
        ],
      },
      query.id,
    ),
  )
  expect(done.artifacts[0].parts.map((part) => part.content?.value)).toEqual([
    { count: 1 },
    Buffer.from('a'),
  ])
  expect(pending(done)).toBe(false)
  const { rpc: next } = messageRequest(parts, true, done)
  expect(next.params).toMatchObject({ message: { contextId: 'c' } })
  expect(next.params).not.toHaveProperty('message.taskId')
  expect(done.progress.a).toBe('complete')
})

test('流式产物保留首块元数据，断开后按订阅快照同步，末段只结束产物', () => {
  const artifact = {
    artifactId: 'report',
    name: '报告',
    description: '分析',
    extensions: ['urn:example'],
    metadata: { sources: ['doc1'] },
    parts: [{ text: '首段' }],
  }
  const update = { ...ids, artifact }
  const first = receive(empty, rpc, frame({ artifactUpdate: update }))
  const append = {
    ...ids,
    append: true,
    artifact: { artifactId: 'report', parts: [{ text: '追加' }] },
  }
  const second = receive(first, rpc, frame({ artifactUpdate: append }))
  expect(second.progress.report).toBe('receiving')
  expect(second.artifacts[0]).toMatchObject({
    ...artifact,
    parts: [{ content: { value: '首段追加' } }],
  })
  const stopped = disconnected(second)
  expect(stopped.progress.report).toBe('partial')
  const sub = taskRequest('t', 'SubscribeToTask')
  expect(isStream(sub)).toBe(true)
  expect(sub.params).toEqual({ id: 't' })
  expect(() => receive(stopped, sub, frame({ artifactUpdate: update }, sub.id), true)).toThrow(
    '快照',
  )
  const snapshot = {
    id: 't',
    contextId: 'c',
    status: { state: 'TASK_STATE_WORKING' },
    artifacts: [artifact],
  }
  const resumed = receive(stopped, sub, frame({ task: snapshot }, sub.id), true)
  const last = receive(
    resumed,
    sub,
    frame({ artifactUpdate: { ...append, lastChunk: true } }, sub.id),
  )
  expect(last.artifacts[0].parts[0].content?.value).toBe('首段追加')
  expect(last.progress.report).toBe('complete')
  expect(pending(last)).toBe(true)
  expect(disconnected(last).progress.report).toBe('complete')
})

test('二进制分片首次读取时只合并一次，断流快照和后续追加各自保留正确字节', () => {
  const chunk = (value: number) =>
    frame({
      artifactUpdate: {
        ...ids,
        append: value !== 0,
        lastChunk: value === 63,
        artifact: { artifactId: 'a', parts: [{ raw: Buffer.from([value]).toString('base64') }] },
      },
    })
  const join = vi.spyOn(Buffer, 'concat')
  try {
    const first = receive(empty, rpc, chunk(0))
    const prefix = receive(first, rpc, chunk(1))
    let reply = prefix
    for (let i = 2; i < 64; i++) reply = receive(reply, rpc, chunk(i))
    expect(join).not.toHaveBeenCalled()
    const part = reply.artifacts[0].parts[0]
    const file = Buffer.from(Array.from({ length: 64 }, (_, i) => i))
    expect(part.content?.value).toEqual(file)
    expect(Part.toJSON(part)).toEqual({ raw: file.toString('base64') })
    expect(join).toHaveBeenCalledTimes(1)
    expect(disconnected(prefix).artifacts[0].parts[0].content?.value).toEqual(Buffer.from([0, 1]))
    const branch = receive(prefix, rpc, chunk(63))
    expect(branch.artifacts[0].parts[0].content?.value).toEqual(Buffer.from([0, 1, 63]))
  } finally {
    join.mockRestore()
  }
})

test('取消回执按独立任务解码，保留已收到的未完成文件，不串任务', () => {
  const cancel = taskRequest('t', 'CancelTask')
  expect(isStream(cancel)).toBe(false)
  expect(cancel.params).toEqual({ id: 't' })
  const artifact = { artifactId: 'a', parts: [{ raw: 'YQ==', filename: 'a.txt' }] }
  const before = receive(empty, rpc, frame({ artifactUpdate: { ...ids, artifact } }))
  const task = { id: 't', contextId: 'c', status: { state: 'TASK_STATE_CANCELED' } }
  const canceled = receive(before, cancel, frame(task, cancel.id))
  expect(canceled.progress.a).toBe('partial')
  expect(canceled.artifacts[0].parts[0].filename).toBe('a.txt')
  expect(pending(canceled)).toBe(false)
  expect(() => receive(before, cancel, frame({ ...task, id: 'other' }, cancel.id))).toThrow(
    '不匹配',
  )
})

const agent = (messageId: string, text = messageId) => ({
  role: 'ROLE_AGENT',
  messageId,
  parts: [{ text }],
})

test('任务快照保留本轮各条消息，状态中重复的消息只显示一次', () => {
  const task = {
    id: 't',
    contextId: 'c',
    history: [agent('旧消息'), { role: 'ROLE_USER' }, agent('第一条'), agent('第二条')],
    status: { state: 'TASK_STATE_COMPLETED', message: agent('第二条') },
  }
  const reply = receive(empty, rpc, frame({ task }))
  expect(reply.messages.map((m) => m.messageId)).toEqual(['第一条', '第二条'])
  expect(replyContent(reply)).toEqual({ updates: [], messages: reply.messages })
})

test('进度按最新事件排列，快照重复收录进度时保留分类，同 ID 的答复取代进度', () => {
  const status = { state: 'TASK_STATE_SUBMITTED', message: agent('a', '已受理') }
  const start = receive(empty, rpc, frame({ task: { id: 't', contextId: 'c', status } }))
  const update = (message: ReturnType<typeof agent>) =>
    frame({ statusUpdate: { ...ids, status: { state: 'TASK_STATE_WORKING', message } } })
  const first = receive(start, rpc, update(agent('b')))
  const next = receive(first, rpc, update(agent('a', '核对中')))
  expect(replyContent(next).updates.map((m) => m.messageId)).toEqual(['b', 'a'])
  expect(replyContent(next).messages).toEqual([])
  expect(replyContent(first).updates.map((m) => m.messageId)).toEqual(['a', 'b'])
  const request = taskRequest('t')
  const snapshot = {
    id: 't',
    contextId: 'c',
    history: [agent('a'), agent('b'), agent('独立消息', '正在整理')],
    status: { state: 'TASK_STATE_COMPLETED', message: agent('a', '结论') },
  }
  const done = receive(next, request, frame(snapshot, request.id))
  const { updates, messages } = replyContent(done)
  expect(updates.map((m) => m.messageId)).toEqual(['b'])
  expect(messages.map((m) => m.parts[0].content?.value)).toEqual(['结论', '正在整理'])
  expect(done.messages).toHaveLength(3)
})

test.each(['TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_AUTH_REQUIRED'])(
  '当前 %s 提示可见，任务继续后不当作进度或结论',
  (state) => {
    const status = { state, message: agent('需要确认') }
    const prompt = receive(empty, rpc, frame({ statusUpdate: { ...ids, status } }))
    expect(replyContent(prompt)).toEqual({ updates: [], messages: prompt.messages })
    const running = receive(
      prompt,
      rpc,
      frame({ task: { id: 't', status: { state: 'TASK_STATE_WORKING' } } }),
    )
    expect(replyContent(running)).toEqual({ updates: [], messages: [] })
    const end = { state: 'TASK_STATE_COMPLETED', message: agent('完成') }
    const done = receive(running, rpc, frame({ statusUpdate: { ...ids, status: end } }))
    expect(replyContent(done).messages.map((m) => m.messageId)).toEqual(['完成'])
    expect(done.messages.map((m) => m.messageId)).toEqual(['需要确认', '完成'])
  },
)

test('分块产物按 ID 追加或替换，异常报文不计入结果', () => {
  const chunk = (text: string, append = false) =>
    frame({
      artifactUpdate: { ...ids, append, artifact: { artifactId: 'a', parts: [{ text }] } },
    })
  const first = receive(empty, rpc, chunk('甲'))
  expect(pending(first)).toBe(true)
  const missing = receive(empty, rpc, chunk('乙', true))
  expect(missing.progress.a).toBe('partial')
  const finished = receive(
    missing,
    rpc,
    frame({
      statusUpdate: { ...ids, status: { state: 'TASK_STATE_COMPLETED' } },
    }),
  )
  expect(finished.progress.a).toBe('partial')
  const second = receive(first, rpc, chunk('乙', true))
  expect(second.artifacts[0].parts.map((part) => part.content?.value)).toEqual(['甲乙'])
  const third = receive(second, rpc, chunk('丙'))
  expect(third.artifacts[0].parts.map((part) => part.content?.value)).toEqual(['丙'])
  expect(() => receive(third, rpc, frame({}, 'wrong'))).toThrow('响应与请求不匹配')
  expect(() =>
    receive(
      third,
      rpc,
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        error: { code: -32001, message: 'Task not found' },
      }),
    ),
  ).toThrow('-32001')
})
