import { expect, it } from 'vitest'
import type { InvocationDetail } from '@shunhua/contracts'
import { excerpt } from './content'
import type { TaggedCall } from './model'
import { collectSnapshot, merge, project, visiblePulses } from './stream'
import { graph, matches, linkId, aliases, messages, visibleCalls } from './model'
import { histogram } from './histogram'

const a: TaggedCall = {
  id: 'a',
  caller: 'agent:x',
  callerName: '研读',
  targetId: 'y',
  targetName: '评审',
  startedAt: new Date(100).toISOString(),
  method: 'GetTask',
  status: 'RUNNING',
  sequence: 1,
  clientOnly: false,
  conversationId: null,
  responseAt: null,
  contextId: null,
  taskId: null,
  taskState: null,
  tags: [],
}
const b: TaggedCall = {
  ...a,
  id: 'b',
  caller: 'agent:y',
  callerName: '评审',
  targetId: 'x',
  targetName: '研读',
  status: 'ERROR',
}
const c: TaggedCall = { ...a, id: 'c', targetId: 'x', targetName: '研读', status: 'OK' }
const update = (calls: TaggedCall[], snapshot = false) => ({ now: 200, calls, snapshot })

it('重连替换未收齐的分页快照，完整交接后才接收实时更新', () => {
  const collect = collectSnapshot()
  expect(collect({ ...update([c], true), more: true, accessRevision: 1 })).toBeUndefined()
  expect(collect({ ...update([a], true), more: true, accessRevision: 2 })).toBeUndefined()
  expect(collect({ ...update([b]), more: true })).toBeUndefined()
  expect(collect({ ...update([c]), now: 300 })).toEqual({
    snapshot: true,
    accessRevision: 2,
    more: false,
    calls: [a, b, c],
    now: 300,
  })
  expect(collect(update([a]))).toEqual(update([a]))
})

it('拓扑按顺序追加同毫秒的帧，终态不重复，重订阅从完整时间索引开始', () => {
  const first = { ...a, sequence: 3, frameTimes: [101, 101] }
  const start = merge(undefined, update([first], true), 100, true)
  const next = { ...first, sequence: 5, frameTimes: [101, 120] }
  const live = merge(start, update([next]), 120, true)
  const end = merge(live, update([{ ...next, status: 'OK', frameTimes: [] }]), 125, true)
  expect(end.entries.get('a')?.frameTimes).toEqual([101, 101, 101, 120])
  expect(start.entries.get('a')?.frameTimes).toEqual([101, 101])
  expect(merge(end, update([first], true), 130, true).entries.get('a')).toEqual(first)
})

it('当前会话保留深层、并行与重复委托，按真实记录计数，隔离同期相同调用方和目标', () => {
  const tag = aliases('lab')
  const send = (id: string, caller: string, targetId: string, parentInvocationId?: string) =>
    tag({
      ...a,
      id,
      caller,
      targetId,
      parentInvocationId,
      method: 'SendStreamingMessage',
      conversationId: 'mine',
      contextId: 'shared',
      taskId: id,
    })
  const mine = [
    send('root', 'user:me', 'x'),
    send('reader', 'agent:x', 'y', 'root'),
    send('review', 'agent:x', 'z', 'root'),
    send('search', 'agent:y', 's', 'reader'),
    send('return', 'agent:s', 'x', 'search'),
    {
      ...send('retry', 'agent:x', 'y', 'return'),
      status: 'FAILED' as const,
      sequence: 4,
      responseAt: b.startedAt,
    },
  ]
  const others = ['another', null, 'another'].map((conversationId, i) => ({
    ...send('other' + i, 'agent:x', 'y', 'elsewhere'),
    conversationId,
    sequence: 2,
    responseAt: b.startedAt,
  }))
  const data = merge(undefined, update([...mine, ...others]), 0, true)
  const { calls, distribution } = project(data, '业务视图', 'mine')
  expect([...calls.keys()]).toEqual(mine.map((c) => c.id))
  expect(calls.get('retry')?.parentInvocationId).toBe('return')
  const { links, errors } = graph(calls)
  expect(errors).toBe(1)
  expect(links.get(linkId(a))).toMatchObject({ total: 2, failed: 1, running: true })
  expect(histogram(distribution, 100, 200, 1)[0]).toMatchObject({ total: 6, errors: 1 })
  expect(project(data, '业务视图').calls.size).toBe(9)
  const branch = { key: 'call:reader', label: '定位的调用' }
  const shuffled = [...others, ...mine.toReversed()]
  expect(
    messages(shuffled, branch, '请求')
      .map((row) => row.call.id)
      .sort(),
  ).toEqual(['reader', 'retry', 'return', 'search'])
  expect(messages(shuffled, branch, '异常').map((row) => row.call.id)).toEqual(['retry'])
  const pulses = visiblePulses(data.pulses, calls).get(linkId(a))
  expect(pulses?.map((p) => p.id)).toEqual(['reader', 'retry', 'retry/4'])
  expect(pulses?.at(-1)?.failed).toBe(true)
})

it('合并委托回复时预览优先显示产物或错误，保留收到的进度和分片', () => {
  const task = { taskId: 'job', contextId: 'topic' }
  const status = {
    state: 'TASK_STATE_WORKING',
    message: { role: 'ROLE_AGENT', messageId: 'log', parts: [{ text: '检索中' }] },
  }
  const chunk = (text: string, append: boolean) => ({
    result: {
      artifactUpdate: {
        ...task,
        append,
        lastChunk: append,
        artifact: {
          artifactId: 'paper',
          parts: [{ text }],
        },
      },
    },
  })
  const record: InvocationDetail = {
    ...a,
    spaceId: 'lab',
    method: 'SendStreamingMessage',
    status: 'OK',
    durationMs: 10,
    failure: null,
    upstreamVersion: '1.0',
    clientBinding: 'JSONRPC',
    upstreamBinding: 'JSONRPC',
    finishedAt: a.startedAt,
    events: [
      { params: {} },
      { result: { statusUpdate: { ...task, status } } },
      chunk('核对', false),
      chunk('完毕', true),
      { result: { statusUpdate: { ...task, status: { state: 'TASK_STATE_COMPLETED' } } } },
    ].map((payload, i) => ({
      sequence: i + 1,
      occurredAt: a.startedAt,
      direction: i ? 'response' : 'request',
      kinds: [],
      payload,
    })),
  }
  expect(excerpt(record, false)).toBe('核对完毕\n检索中')
  record.status = 'ERROR'
  record.events.splice(3)
  record.events.push({
    ...record.events[2],
    sequence: 4,
    payload: { error: { message: '检索服务不可用' } },
  })
  expect(excerpt(record, false)).toBe('检索服务不可用\n核对\n检索中')
})

it('业务视图统一过滤节点、连线、通信记录和时间分布，协议视图保留全部记录', () => {
  const send = { ...a, method: 'SendMessage' }
  const stream = { ...b, method: 'SendStreamingMessage', responseAt: b.startedAt }
  const controls = ['GetTask', 'ListTasks', 'SubscribeToTask', 'CancelTask', 'Invalid'].map(
    (method) => ({ ...c, method, id: method, caller: 'agent:hidden' }),
  )
  const { entries } = merge(undefined, update([send, stream, ...controls], true), 0, true)
  const { calls, links, people, errors } = graph(visibleCalls(entries, '业务视图'))
  expect(people.size).toBe(2)
  expect(links.size).toBe(2)
  expect(errors).toBe(1)
  expect(messages(calls, undefined, '全部').map((r) => r.key)).toEqual(['a/1', 'b/1', 'b/2'])
  expect(histogram(calls, 100, 200, 1)[0]).toMatchObject({ total: 2, errors: 1 })
  expect(graph(visibleCalls(entries, '协议视图')).calls).toEqual([send, stream, ...controls])
})

it('查询和取消只附到同一任务对应轮次，失败的取消请求不能确认已取消', () => {
  const tag = aliases('space')
  const row = (n: number, method: string, extra: Partial<TaggedCall> = {}) => {
    const at = new Date(n).toISOString()
    return tag({
      ...a,
      status: 'OK',
      id: String(n),
      startedAt: at,
      responseAt: at,
      method,
      taskId: 'same',
      ...extra,
    })
  }
  const data = [
    row(1, 'SendMessage'),
    row(2, 'CancelTask', { status: 'ERROR' }),
    row(3, 'SendStreamingMessage'),
    row(4, 'GetTask', { caller: 'agent:z', status: 'ERROR' }),
    row(5, 'SubscribeToTask', { targetId: 'x', status: 'ERROR' }),
    row(6, 'GetTask', { taskId: null, status: 'ERROR' }),
    row(7, 'CancelTask', { taskState: 'TASK_STATE_CANCELED' }),
    row(8, 'GetTask', { taskState: 'TASK_STATE_WORKING' }),
  ]
  const { entries } = merge(undefined, update(data.reverse(), true), 0, true)
  const visible = visibleCalls(entries, '业务视图')
  expect(visible.get('1')?.issue?.id).toBe('2')
  expect(visible.get('1')?.update).toBeUndefined()
  expect(visible.get('3')?.issue).toBeUndefined()
  expect(visible.get('3')?.update?.taskState).toBe('TASK_STATE_CANCELED')
  expect(entries.get('3')?.update).toBeUndefined()
})

it('按方向统计错误，节点含双向和自调用，同一请求只计一次', () => {
  const rows = [a, b, c, { ...a, id: 'd', status: 'FAILED' as const }]
  const { calls, people, links } = graph(merge(undefined, update(rows, true), 0, true).entries)
  expect(people.size).toBe(2)
  expect(people.get('agent:x')?.total).toBe(4)
  expect(links.size).toBe(3)
  expect(links.get(linkId(a))).toMatchObject({ total: 2, failed: 1, running: true })
  expect(calls.filter((r) => matches(r, 'agent:x'))).toHaveLength(4)
  expect(calls.filter((r) => matches(r, 'agent:y'))).toHaveLength(3)
  expect(calls.filter((r) => matches(r, linkId(b)))).toEqual([b])
  expect(histogram(calls, 100, 200, 1)[0].total).toBe(4)
  expect(histogram(calls, 0, 100, 1)).toEqual([])
})

it('异常归入请求发起时段，通信记录保留跨柱回复', () => {
  const reply = { ...b, responseAt: new Date(60000).toISOString() }
  const rows = messages([reply], undefined, '全部')
  expect(rows.map((r) => r.kind)).toEqual(['请求', '异常'])
  expect(histogram([reply], 0, 60000, 60)[0]).toMatchObject({ total: 1, errors: 1 })
  expect(histogram([reply], 60000, 120000, 60)).toEqual([])
})

it('快照静默，增量按调用 ID 更新，重复通知不会重放请求或响应', () => {
  const data = merge(undefined, update([a]), 0, true)
  const done = { ...a, status: 'OK' as const, sequence: 2 }
  const next = merge(data, update([done]), 100, true)
  expect(
    merge(next, update([done]), 150, true)
      .pulses.get(linkId(a))
      ?.map((p) => p.reverse),
  ).toEqual([false, true])
  expect(next.entries.size).toBe(1)
  expect(next.entries.get('a')).toEqual(done)
  expect(merge(next, update([done], true), 200, true).pulses.size).toBe(0)
  expect(merge(undefined, update([done]), 200, false).pulses.size).toBe(0)
})

it('连接中断即使没有新增响应帧也只触发一次异常回传', () => {
  const first = merge(undefined, update([a]), 0, true)
  const stopped = { ...a, status: 'DISCONNECTED' as const, responseAt: b.startedAt }
  const data = merge(first, update([stopped]), 70, true)
  expect(merge(data, update([stopped]), 90, true).pulses.get(linkId(a))).toEqual([
    expect.objectContaining({ reverse: false }),
    expect.objectContaining({ reverse: true, failed: true }),
  ])
})

it('同名 ID 按空间、调用身份、目标隔离，缺少标识时不显示标签', () => {
  const tag = aliases('lab')
  const item = { ...a, contextId: 'same', taskId: 'same', responseAt: new Date(500).toISOString() }
  const first = tag(item)
  const next = tag({
    ...item,
    id: 'next',
    taskId: 'another',
    responseAt: new Date(300).toISOString(),
  })
  const others = [
    tag({ ...item, id: 'another-user', caller: 'user:x' }),
    tag({ ...item, id: 'another-agent', targetId: 'z' }),
    aliases('other')(item),
  ]
  expect(tag(a).tags).toEqual([])
  expect(tag(item).tags).toEqual(first.tags)
  expect(first.tags[0]).toEqual(next.tags[0])
  const calls = [first, next, ...others]
  expect(messages(calls, first.tags[0], '全部').map((r) => r.key)).toEqual([
    'a/1',
    'next/1',
    'next/2',
    'a/2',
  ])
  expect(messages(calls, first.tags[1], '响应').map((r) => r.key)).toEqual(['a/2'])
  expect(messages([tag({ ...item, status: 'DISCONNECTED' })], undefined, '异常')).toHaveLength(1)
})
