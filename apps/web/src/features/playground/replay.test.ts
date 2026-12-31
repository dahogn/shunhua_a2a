import { expect, test } from 'vitest'
import { Part } from '@a2a-js/sdk'
import { empty, messageRequest, replyContent, taskRequest, type Rpc } from '../../lib/a2a/protocol'
import {
  appendHistory,
  expireTurns,
  nextExpiry,
  refreshTurns,
  replay,
  turnKey,
  type HistoryPage,
} from './replay'

const parts = [Part.fromJSON({ text: '开始' })]
const { rpc } = messageRequest(parts, true, empty)
const initial: HistoryPage = {
  id: 'local',
  execution: 'idle',
  contextId: null,
  activeTaskId: null,
  taskState: null,
  next: null,
  invocations: [],
}
function invocation(request: Rpc, ...results: unknown[]) {
  return {
    id: request.id,
    method: request.method,
    status: results.length ? 'OK' : 'DISCONNECTED',
    taskState: null,
    bodyState: 'available' as const,
    bodyExpiresAt: null,
    sequence: results.length + 1,
    events: [
      { payload: request },
      ...results.map((result) => ({ payload: { jsonrpc: '2.0', id: request.id, result } })),
    ],
  }
}

function delta(page: HistoryPage, after: number) {
  const { id, execution, contextId, activeTaskId, taskState, invocations } = page
  const call = invocations.at(-1)!
  return {
    id,
    execution,
    contextId,
    activeTaskId,
    taskState,
    after,
    append: { ...call, events: call.events.slice(after) },
  }
}

test('首帧前断开保留请求和结果未知提示，直接回复保留上下文', () => {
  const [unknown] = replay({ ...initial, invocations: [invocation(rpc)] })
  expect(unknown.calls[0].error).toContain('结果未知')
  expect(unknown.message?.parts).toEqual(parts)
  const message = { role: 'ROLE_AGENT', messageId: 'm', contextId: 'c', parts: [{ text: '收到' }] }
  const [direct] = replay({
    ...initial,
    contextId: 'c',
    invocations: [invocation(rpc, { message })],
  })
  expect(direct.reply.messages).toHaveLength(1)
  expect(messageRequest(parts, false, direct.reply).rpc.params).toMatchObject({
    message: { contextId: 'c' },
  })
})

test('刷新后台会话时保留早期轮次，首帧前不误报断开，中间分块保留接收状态', () => {
  const older = replay({
    ...initial,
    invocations: [invocation(messageRequest(parts, false, empty).rpc)],
  })
  const page: HistoryPage = {
    ...initial,
    execution: 'running',
    invocations: [{ ...invocation(rpc), status: 'RUNNING' }],
  }
  const [pending] = replay(page)
  expect(turnKey(pending)).toBe(turnKey({ ...pending, calls: [{ request: rpc, frames: [] }] }))
  expect(pending.calls[0].error).toBeUndefined()
  const task = { id: 't', contextId: 'c', status: { state: 'TASK_STATE_WORKING' } }
  const artifact = { artifactId: 'file', parts: [{ text: '开始' }] }
  const stream = invocation(
    rpc,
    { task },
    { artifactUpdate: { taskId: 't', contextId: 'c', artifact } },
  )
  const working: HistoryPage = {
    ...page,
    activeTaskId: task.id,
    taskState: task.status.state,
    contextId: task.contextId,
    invocations: [{ ...stream, status: 'RUNNING' }],
  }
  const updated = refreshTurns([...older, pending], working)
  expect(updated).toHaveLength(2)
  expect(updated[0]).toBe(older[0])
  expect(updated[1].reply.progress.file).toBe('receiving')
  expect(refreshTurns(updated, { ...working, execution: 'unknown' })[1].reply.progress.file).toBe(
    'partial',
  )
})

test('追加首帧、产物分片和终态与全量回放一致，复用早期轮次和未变附件', () => {
  const older = invocation(messageRequest(parts, false, empty).rpc)
  const pending = replay({
    ...initial,
    execution: 'running',
    invocations: [older, { ...invocation(rpc), status: 'RUNNING' }],
  })
  const ids = { taskId: 't', contextId: 'c' }
  const taskState = 'TASK_STATE_WORKING'
  const file = { artifactId: 'file', parts: [{ filename: 'report.bin', raw: 'AQID' }] }
  const task = { id: 't', contextId: 'c', status: { state: taskState }, artifacts: [file] }
  const chunk = (text: string, append: boolean) => ({
    artifactUpdate: {
      ...ids,
      artifact: { artifactId: 'summary', parts: [{ text }] },
      append,
      lastChunk: append,
    },
  })
  const first = [{ task }, chunk('开始', false)]
  const working: HistoryPage = {
    ...initial,
    execution: 'running',
    activeTaskId: 't',
    contextId: 'c',
    taskState,
    invocations: [older, { ...invocation(rpc, ...first), status: 'RUNNING', taskState }],
  }
  const updates = delta(working, 1)
  const running = appendHistory(pending, updates)!
  expect(running).toEqual(replay(working))
  expect(appendHistory(running, updates)).toBeNull()
  const status = { state: 'TASK_STATE_COMPLETED' }
  const end = invocation(rpc, ...first, chunk('整理', true), { statusUpdate: { ...ids, status } })
  const completed: HistoryPage = {
    ...initial,
    contextId: 'c',
    taskState: status.state,
    invocations: [older, { ...end, taskState: status.state }],
  }
  const result = appendHistory(running, delta(completed, 3))!
  expect(result).toEqual(replay(completed))
  expect(result[0]).toBe(pending[0])
  expect(result[1].reply.artifacts[0]).toBe(running[1].reply.artifacts[0])
  expect(result[1].reply.artifacts[1].parts[0].content?.value).toBe('开始整理')
  expect(running[1].reply.progress.summary).toBe('receiving')
})

test('增量拒绝错位的调用、帧序号和已经到期的正文', () => {
  const due = Date.now() + 60000
  const bodyExpiresAt = new Date(due).toISOString()
  const pending = replay({
    ...initial,
    execution: 'running',
    invocations: [{ ...invocation(rpc), status: 'RUNNING', bodyExpiresAt }],
  })
  const message = { role: 'ROLE_AGENT', messageId: 'm', parts: [{ text: '已收到' }] }
  const reply = { ...invocation(rpc, { message }), bodyExpiresAt }
  const page = { ...initial, invocations: [reply] }
  const update = delta(page, 1)
  const changed = (patch: Partial<typeof update.append>) =>
    appendHistory(pending, { ...update, append: { ...update.append, ...patch } })
  expect(appendHistory(pending, update)).toEqual(replay(page))
  // 某次落库失败后，后续事件可以跳号。下一轮应以实际的末帧序号为准。
  expect(changed({ sequence: 3 })).toEqual(
    replay({ ...page, invocations: [{ ...reply, sequence: 3 }] }),
  )
  expect(changed({ events: [] })).toBeNull()
  expect(changed({ id: 'other' })).toBeNull()
  expect(changed({ sequence: 1 })).toBeNull()
  expect(changed({ bodyState: 'expired' })).toBeNull()
  expect(changed({ bodyExpiresAt: null })).toBeNull()
  expect(appendHistory(expireTurns(pending, due), update)).toBeNull()
  expect(pending[0].calls[0].frames).toEqual([])
})

test('首帧前失联时即使没有新增响应也同步未知结果', () => {
  const page = { ...initial, invocations: [invocation(rpc)], execution: 'unknown' as const }
  const pending = replay({
    ...initial,
    execution: 'running',
    invocations: [{ ...invocation(rpc), status: 'RUNNING' }],
  })
  const lost = appendHistory(pending, delta(page, 1))
  expect(lost).toEqual(replay(page))
  expect(lost?.[0].calls[0].frames).toBe(pending[0].calls[0].frames)
  expect(lost?.[0].calls[0].error).toContain('结果未知')
  expect(pending[0].calls[0].error).toBeUndefined()
})

test('历史查询、订阅按轮次归并，快照替换分块，续答后新任务只沿用上下文', () => {
  const ids = { taskId: 't', contextId: 'c' }
  const message = { role: 'ROLE_AGENT', messageId: 'ask', parts: [{ text: '选哪天？' }] }
  const task = { id: 't', contextId: 'c', status: { state: 'TASK_STATE_INPUT_REQUIRED', message } }
  const query = invocation(taskRequest('t'), task)
  const first = invocation(rpc, { task })
  const waiting = {
    ...initial,
    contextId: 'c',
    activeTaskId: 't',
    taskState: task.status.state,
    invocations: [first, query],
  }
  const next = messageRequest(parts, true, replay(waiting)[0].reply).rpc
  expect(next.params).toMatchObject({ message: ids })
  const artifact = { artifactId: 'a', parts: [{ text: '内容' }] }
  const update = { role: 'ROLE_AGENT', messageId: 'step', parts: [{ text: '整理中' }] }
  const working = {
    ...task,
    history: [message, { role: 'ROLE_USER', parts: [{ text: '今天' }] }],
    status: { state: 'TASK_STATE_WORKING', message: update },
    artifacts: [artifact],
  }
  const stream = invocation(next, { task: working })
  const status = { state: 'TASK_STATE_COMPLETED' }
  const sub = invocation(
    taskRequest('t', 'SubscribeToTask'),
    { task: working },
    { statusUpdate: { ...ids, status } },
  )
  const turns = replay({
    ...waiting,
    activeTaskId: null,
    taskState: status.state,
    invocations: [first, query, stream, sub],
  })
  expect(turns.map((t) => t.calls.length)).toEqual([2, 2])
  expect(replyContent(turns[0].reply).messages.map((m) => m.messageId)).toEqual(['ask'])
  expect(replyContent(turns[1].reply).updates.map((m) => m.messageId)).toEqual(['step'])
  expect(replyContent(turns[1].reply).messages).toEqual([])
  expect(turns[1].reply.artifacts).toHaveLength(1)
  const subsequent = messageRequest(parts, false, turns[1].reply).rpc
  expect(subsequent.params).toMatchObject({ message: { contextId: 'c' } })
  expect(subsequent.params).not.toHaveProperty('message.taskId')
})

test('仅存元数据时按真实调用编号归并，恢复查询和补充输入所需的任务归属', () => {
  const taskState = 'TASK_STATE_INPUT_REQUIRED'
  const item = {
    id: 'send-id',
    status: 'OK',
    method: rpc.method,
    taskState,
    bodyExpiresAt: null,
    bodyState: 'metadata' as const,
    sequence: 2,
    events: [],
  }
  const page = {
    ...initial,
    activeTaskId: 't',
    contextId: 'c',
    taskState,
    invocations: [item, { ...item, id: 'query-id', method: 'GetTask' }],
  }
  const [turn] = replay(page)
  expect(turn.calls.map((c) => c.invocationId)).toEqual(['send-id', 'query-id'])
  expect(turn.message).toBeUndefined()
  expect(turn.calls[0].request).toBeUndefined()
  expect(messageRequest(parts, true, turn.reply).rpc.params).toMatchObject({
    message: { taskId: 't', contextId: 'c' },
  })
  expect(taskRequest(turn.reply.taskId!).params).toMatchObject({ id: 't' })
  const live = replay({
    ...page,
    invocations: [{ ...invocation(rpc), id: item.id, status: 'RUNNING' }],
  })
  live[0].calls[0].stored = undefined
  const refreshed = refreshTurns(live, page)
  expect(refreshed[0].message?.parts).toEqual(parts)
  expect(replay(page)[0].message).toBeUndefined()
  expect(
    refreshTurns(live, {
      ...page,
      invocations: [{ ...item, bodyState: 'restricted' }],
    })[0].message,
  ).toBeUndefined()
})

test('单次调用到期清除旧消息、协议和附件，同轮仍有效的任务查询可以独立保留', () => {
  const due = Date.now() + 60000
  const task = { id: 't', contextId: 'c', status: { state: 'TASK_STATE_WORKING' } }
  const message = { role: 'ROLE_AGENT', messageId: 'step', parts: [{ text: '私有进度' }] }
  const status = { ...task.status, message }
  const artifact = { artifactId: 'file', parts: [{ text: '私有内容' }] }
  const page = {
    ...initial,
    activeTaskId: 't',
    contextId: 'c',
    taskState: task.status.state,
    invocations: [
      {
        ...invocation(rpc, { task: { ...task, status, artifacts: [artifact] } }),
        bodyExpiresAt: new Date(due).toISOString(),
      },
      invocation(taskRequest('t'), task),
    ],
  }
  const turns = replay(page)
  expect(nextExpiry(turns)).toBe(new Date(due).toISOString())
  expect(replyContent(turns[0].reply).updates).toHaveLength(1)
  expect(JSON.stringify(turns)).toContain('私有内容')
  expect(expireTurns(turns, due - 1)[0]).toBe(turns[0])
  const [expired] = expireTurns(turns, due)
  expect(nextExpiry([expired])).toBeUndefined()
  expect(expired.calls[0].stored?.bodyState).toBe('expired')
  expect(expired.calls[1].request?.method).toBe('GetTask')
  expect(expired.reply.taskId).toBe('t')
  expect(replyContent(expired.reply)).toEqual({ updates: [], messages: [] })
  expect(expired.message).toBeUndefined()
  expect(JSON.stringify(expired)).not.toMatch(/私有内容|私有进度|开始/)
  const first = { ...page.invocations[0], bodyExpiresAt: new Date(0).toISOString() }
  const stale = replay({ ...page, invocations: [first] })[0]
  expect(stale.reply.artifacts).toEqual([])
  expect(stale.calls[0].frames).toEqual([])
})
