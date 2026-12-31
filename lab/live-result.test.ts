import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSSEEvent, formatSSEErrorEvent, StreamResponse } from '@a2a-js/sdk'
import { liveResult } from './live-result.ts'

const rpc = { jsonrpc: '2.0', id: 'call' }
const ref = { taskId: 'task', contextId: 'context' }
const frame = (result: unknown) =>
  formatSSEEvent({ ...rpc, result: StreamResponse.toJSON(StreamResponse.fromJSON(result)) })
const task = frame({
  task: { id: ref.taskId, contextId: ref.contextId, status: { state: 'TASK_STATE_WORKING' } },
})
const status = (state: string, link = ref) =>
  frame({ statusUpdate: { ...link, status: { state } } })
const done = status('TASK_STATE_COMPLETED')
const chunk = (text: string, append: boolean, lastChunk: boolean, artifactId = 'report') =>
  frame({
    artifactUpdate: { ...ref, artifact: { artifactId, parts: [{ text }] }, append, lastChunk },
  })
const headers = { 'Content-Type': 'text/event-stream; charset=utf-8' }
const options = { checkPublic() {}, onTask() {} }
const read = (data: string) => liveResult(new Response(data, { headers }), rpc.id, options)

test('工作中立即记录任务 ID，兼容心跳和跨 UTF-8 字节的多段成果', async () => {
  const encoder = new TextEncoder()
  let send!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      send = controller
    },
  })
  send.enqueue(encoder.encode(': connected\n\n' + task))
  const seen: string[] = []
  const result = await liveResult(new Response(body, { headers }), rpc.id, {
    previous: ref,
    checkPublic() {
      seen.push('event')
    },
    onTask(id) {
      seen.push(id)
      const bytes = encoder.encode(chunk('舜', false, false) + chunk('华', true, true) + done)
      const cut = bytes.indexOf(encoder.encode('舜')[0]) + 1
      send.enqueue(bytes.subarray(0, cut))
      send.enqueue(bytes.subarray(cut))
      send.close()
    },
  })
  assert.deepEqual(seen, ['event', ref.taskId, 'event', 'event', 'event'])
  assert.deepEqual(result, { taskId: ref.taskId, state: 'TASK_STATE_COMPLETED', output: '舜华' })
})

test('需要输入和失败保留原任务状态，缺少终态或缺少最后一片不能完成', async () => {
  for (const state of ['TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_FAILED'])
    assert.deepEqual(await read(task + status(state)), { taskId: ref.taskId, state, output: '' })
  await assert.rejects(read(task + chunk('未确认', false, true)), /结果未知.*勿直接重发/)
  await assert.rejects(read(task + chunk('未完成', false, false) + done), /未收到完整成果/)
})

test('拒绝错配的请求、续接上下文及混入其他任务或成果的事件', async () => {
  await assert.rejects(
    liveResult(new Response(task, { headers }), 'other', options),
    /入口请求不匹配/,
  )
  await assert.rejects(
    liveResult(new Response(task, { headers }), rpc.id, {
      ...options,
      previous: { ...ref, contextId: 'other' },
    }),
    /续接任务不匹配/,
  )
  await assert.rejects(
    read(task + status('TASK_STATE_FAILED', { ...ref, taskId: 'other' })),
    /入口任务不匹配/,
  )
  const first = chunk('甲', false, false)
  for (const next of [chunk('乙', true, true, 'other'), chunk('乙', false, true)])
    await assert.rejects(read(task + first + next + done), /成果分片不连续/)
})

test('错误只披露错误码，终态后仍需读完原流，断开不泄露原文', async () => {
  const error = { ...rpc, error: { code: -32006, message: 'private' } }
  const safe = (reason: Error) =>
    /-32006.*勿直接重发/.test(reason.message) && !reason.message.includes('private')
  await assert.rejects(liveResult(Response.json(error), rpc.id, options), safe)
  await assert.rejects(
    read(task + chunk('完成', false, true) + done + formatSSEErrorEvent(error)),
    safe,
  )
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(new Error('private'))
    },
  })
  for (const response of [
    new Response(body, { headers }),
    new Response('data: private\n\n', { headers }),
  ])
    await assert.rejects(
      liveResult(response, rpc.id, options),
      (reason: Error) =>
        /结果未知.*勿直接重发/.test(reason.message) && !reason.message.includes('private'),
    )
})
