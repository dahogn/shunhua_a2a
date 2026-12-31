import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stats } from './research.ts'
import { x } from './scenarios.ts'
import {
  audit,
  metrics,
  verifyDeliverables,
  type RecordDetail,
  type CanvasCall,
} from './acceptance.ts'

function sample() {
  const records = new Map<string, RecordDetail>()
  const snapshot: CanvasCall[] = []
  const add = (
    id: string,
    targetId: string,
    parent?: RecordDetail,
    state = 'TASK_STATE_COMPLETED',
  ) => {
    const taskId = 'task-' + id
    const messageId = 'message-' + id
    const caller = parent ? 'agent:' + parent.targetId : 'user:me'
    const status = { state }
    const output = parent
      ? targetId === 'data'
        ? stats(x).chart
        : '提交成果'
      : '评审修订 74.1、76.3、0.785。We compare learning outcomes across course assignments and independent exams in this report.'
    const artifact = { artifactId: id, parts: [{ text: output }], metadata: { calls: [] } }
    const replies = parent
      ? [
          { task: { id: taskId, status: { state: 'TASK_STATE_WORKING' } } },
          ...(state === 'TASK_STATE_COMPLETED'
            ? [{ artifactUpdate: { artifact, taskId, lastChunk: true } }]
            : []),
          { statusUpdate: { taskId, status } },
        ]
      : [{ task: { id: taskId, artifacts: [artifact], status } }]
    const row: RecordDetail = {
      id,
      targetId,
      caller,
      callerName: caller,
      targetName: targetId,
      spaceId: 'space',
      startedAt: new Date().toISOString(),
      traceId: parent?.traceId ?? 'trace-' + id,
      spanId: 'span-' + id,
      parentSpanId: parent?.spanId ?? null,
      parentInvocationId: parent?.id ?? null,
      childInvocations: [],
      method: parent ? 'SendStreamingMessage' : 'SendMessage',
      status: state === 'TASK_STATE_FAILED' ? 'FAILED' : 'OK',
      taskState: state,
      events: [
        { sequence: 1, payload: { params: { message: { messageId, parts: [{ text: '问题' }] } } } },
        ...replies.map((result, i) => ({ sequence: i + 2, payload: { result } })),
      ],
    }
    parent?.childInvocations.push({ id })
    // 特意不给失败和取消的任务填回执，网关记录仍须完整。
    if (parent && state === 'TASK_STATE_COMPLETED') {
      for (
        let p: RecordDetail | undefined = parent;
        p;
        p = records.get(p.parentInvocationId ?? '')
      ) {
        const result = p.events.at(-2)?.payload.result ?? p.events.at(-1)?.payload.result
        const parentArtifact = result?.artifactUpdate?.artifact ?? result?.task?.artifacts?.[0]
        parentArtifact!.metadata!.calls!.push({
          caller: parent.targetId,
          target: targetId,
          taskId,
          messageId,
          state,
          parentMessageId: 'message-' + parent.id,
        })
      }
    }
    records.set(id, row)
    snapshot.push({ ...row, conversationId: 'this', taskId, sequence: row.events.length })
    return row
  }
  const root = add('1', 'report')
  const review = add('2', 'review', root)
  const data = add('3', 'data', review)
  add('4', 'review', data)
  add('5', 'review', root)
  add('6', 'reader', root)
  add('7', 'translate', root, 'TASK_STATE_FAILED')
  add('8', 'search', root, 'TASK_STATE_CANCELED')
  add('9', 'report')
  snapshot.at(-1)!.conversationId = 'another'
  return {
    snapshot,
    root,
    records,
    run: () => audit(root, snapshot, async (id) => records.get(id)!),
  }
}

test('按网关父子记录复核分支、往返、复访、失败和取消，排除同目标的并发入口', async () => {
  const { tasks } = await sample().run()
  assert.equal(tasks.length, 8)
  assert(tasks.some((t) => t.row.taskState === 'TASK_STATE_CANCELED'))
  assert(tasks.some((t) => t.row.status === 'FAILED'))
  assert.deepEqual(metrics(tasks), { depth: 3, branches: 2, repeats: 1 })
  verifyDeliverables('report', tasks, (name) => name)
  tasks[0].output = tasks[0].output.replace('0.785', '0.95')
  assert.throws(() => verifyDeliverables('report', tasks, (name) => name), /复算值/)
})

test('追踪在中间层中断时分别核对每跳，保留所有已核验委托', async () => {
  const scenario = sample()
  const first = await scenario.run()
  assert.deepEqual(first.interrupted, [])
  scenario.records.get('3')!.parentSpanId = null
  scenario.records.get('6')!.traceId = 'other'
  const next = await scenario.run()
  assert.deepEqual(next.interrupted.sort(), ['3', '6'])
  assert.equal(next.records.length, first.records.length)
})

test('争议复核需要收到评审后再送修订稿，平行请求和失败任务不算第二轮', async () => {
  const { tasks } = await sample().run()
  const [first, next] = tasks.filter((t) => t.row.targetId === 'review')
  const verify = () => verifyDeliverables('conflict', [tasks[0], first, next], (name) => name)
  next.text = '请复核修订稿'
  next.output = '两项已解决'
  first.row.finishedAt = '2026-01-01T12:00:00.000Z'
  next.row.startedAt = '2026-01-01T11:59:59.000Z'
  assert.throws(verify, /两轮/)
  next.row.startedAt = '2026-01-01T12:00:01.000Z'
  verify()
  next.row.status = 'FAILED'
  assert.throws(verify, /两轮/)
})

test('即使作业直方图正确，也要识别额外手写的频数图', async () => {
  const { tasks } = await sample().run()
  const data = tasks.find((t) => t.row.targetId === 'data')!
  data.output = '74.1 76.3 0.785\n' + data.output
  verifyDeliverables('data', [data], (name) => name)
  data.output += '\n' + stats(x).chart.replaceAll(' ', '   ')
  verifyDeliverables('data', [data], (name) => name)
  data.output = '[87, 91] ███ 3\n' + data.output
  assert.throws(() => verifyDeliverables('data', [data], (name) => name), /额外/)
})

test('画布会话、网关记录或产物缺少委托时拒绝验收', async () => {
  const missing = sample()
  missing.snapshot[2].conversationId = 'another'
  await assert.rejects(missing.run(), /当前会话缺少调用/)
  const unbound = sample()
  unbound.snapshot[0].taskId = null
  await assert.rejects(unbound.run(), /画布缺少可核对的任务归属/)
  const mismatched = sample()
  mismatched.snapshot[0].taskId = 'another-task'
  await assert.rejects(mismatched.run(), /任务编号与画布不符/)
  const omitted = sample()
  omitted.root.childInvocations.pop()
  await assert.rejects(omitted.run(), /调用详情遗漏/)
  const invalid = sample()
  invalid.root.events.at(-1)!.payload.result!.task!.artifacts![0].metadata!.calls!.pop()
  await assert.rejects(invalid.run(), /未完整汇总/)
})

test('不能根据相同角色或同一时间误认父任务，拒绝越界的网关关联', async () => {
  const mixed = sample()
  mixed.records.get('3')!.parentInvocationId = '5'
  await assert.rejects(mixed.run(), /父子调用身份不符/)
  const elsewhere = sample()
  elsewhere.records.get('3')!.spaceId = 'other'
  await assert.rejects(elsewhere.run(), /下游记录或空间不符/)
})

test('画布流式入口拼接分片并核对结束事件，不能混入另一任务的状态', async () => {
  const { root, snapshot, run } = sample()
  const task = root.events.pop()!.payload.result!.task!
  const first = task.artifacts![0]
  const taskId = task.id
  const statusUpdate = { taskId, status: task.status }
  const second = { artifactId: first.artifactId, parts: [{ text: '第二片' }] }
  root.events.push(
    {
      sequence: 2,
      payload: { result: { task: { id: taskId, status: { state: 'TASK_STATE_WORKING' } } } },
    },
    { sequence: 3, payload: { result: { artifactUpdate: { taskId, artifact: first } } } },
    {
      sequence: 4,
      payload: { result: { artifactUpdate: { taskId, artifact: second, lastChunk: true } } },
    },
    { sequence: 5, payload: { result: { statusUpdate } } },
  )
  root.method = snapshot[0].method = 'SendStreamingMessage'
  snapshot[0].sequence = root.events.length
  assert((await run()).tasks[0].output.endsWith('第二片'))
  statusUpdate.taskId = 'task-9'
  await assert.rejects(run(), /事件混入其他任务/)
})
