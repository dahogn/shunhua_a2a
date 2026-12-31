import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { mean, sampleCorrelation } from 'simple-statistics'
import { stats } from './research.ts'
import { scenarios, x, y, type ScenarioName } from './scenarios.ts'
import type { Role } from './roles.ts'

type Receipt = {
  caller: string
  target: string
  parentMessageId: string
  messageId: string
  taskId: string
  state: string
}
type Artifact = {
  artifactId: string
  parts: { text?: string }[]
  metadata?: { sources?: { doi: string }[]; calls?: Receipt[] }
}
type Frame = {
  sequence: number
  payload: {
    params?: { message?: { messageId: string; parts: { text?: string }[] } }
    result?: {
      id?: string
      status?: { state: string }
      task?: { id: string; artifacts?: Artifact[]; status: { state: string } }
      artifactUpdate?: { taskId: string; artifact: Artifact; lastChunk?: boolean }
      statusUpdate?: { taskId: string; status: { state: string } }
    }
  }
}
type Link = {
  id: string
  parentInvocationId: string | null
  caller: string
  targetId: string
  method: string
  status: string
  taskState: string | null
}
export type CanvasCall = Link & {
  conversationId: string | null
  taskId: string | null
  sequence: number
}
export type RecordDetail = Link & {
  traceId: string | null
  spanId: string | null
  parentSpanId: string | null
  spaceId: string
  callerName: string
  targetName: string
  startedAt: string
  finishedAt?: string | null
  childInvocations: { id: string }[]
  events: Frame[]
}
export const sends = (row: Link) =>
  row.method === 'SendMessage' || row.method === 'SendStreamingMessage'
const completed = (row: Link) => row.status === 'OK' && row.taskState === 'TASK_STATE_COMPLETED'
const content = (value?: { parts: { text?: string }[] }) =>
  value?.parts.map((part) => part.text ?? '').join('') ?? ''

function outcome(row: RecordDetail) {
  const { events } = row
  assert(events.length && events.every((event, i) => event.sequence === i + 1), '事件序号不连续')
  const request = events[0].payload.params?.message
  if (sends(row)) assert(request?.messageId, '业务调用缺少消息编号')
  const results = events.flatMap((event) => event.payload.result ?? [])
  const first = results[0]?.task
  const chunks = results.flatMap((result) => result.artifactUpdate ?? [])
  const last = results.at(-1)
  const taskId = first?.id ?? last?.statusUpdate?.taskId ?? chunks[0]?.taskId ?? last?.id
  const status = last?.statusUpdate?.status ?? last?.task?.status ?? last?.status
  if (status) assert(status.state === row.taskState, '事件状态与网关不符')
  for (const result of results) {
    const id = result.task?.id ?? result.statusUpdate?.taskId ?? result.artifactUpdate?.taskId
    if (id) assert(id === taskId, '事件混入其他任务')
  }
  const artifact = chunks[0]?.artifact ?? first?.artifacts?.[0]
  const output = chunks.length
    ? chunks.map((part) => content(part.artifact)).join('')
    : content(artifact)
  if (sends(row) && completed(row)) {
    assert(status?.state === row.taskState && taskId, '完成事件与任务状态不符')
    assert(output.trim() && artifact?.artifactId, '已完成的委托缺少成果')
    if (row.method === 'SendStreamingMessage') {
      assert(chunks.at(-1)?.lastChunk, '流式成果缺少结尾')
      assert(
        chunks.every((part) => part.artifact.artifactId === artifact.artifactId),
        '流式成果混入其他产物',
      )
    }
  }
  return {
    row,
    taskId,
    messageId: request?.messageId,
    text: content(request),
    output,
    calls: artifact?.metadata?.calls ?? [],
    sources: artifact?.metadata?.sources ?? [],
  }
}

// 先遍历网关记录，再与快照和产物交叉核对。回执遗漏失败分支不能让它从验收中消失。
export async function audit(
  root: RecordDetail,
  snapshot: CanvasCall[],
  read: (id: string) => Promise<RecordDetail>,
) {
  assert(sends(root) && !root.parentInvocationId, '需要用户入口的业务调用 ID')
  const canvas = new Map(snapshot.map((call) => [call.id, call]))
  assert(canvas.size === snapshot.length, '画布有重复调用')
  const conversation = canvas.get(root.id)?.conversationId
  assert(conversation, '画布缺少本人的入口会话')
  const pending = [{ row: root, depth: 0 }]
  const seen = new Set([root.id])
  const records = []
  const interrupted: string[] = []
  for (const { row, depth } of pending) {
    const call = canvas.get(row.id)
    assert(call && call.conversationId === conversation, '当前会话缺少调用 ' + row.id)
    for (const key of [
      'parentInvocationId',
      'caller',
      'targetId',
      'method',
      'status',
      'taskState',
    ] as const)
      assert(row[key] === call[key], '画布与记录不一致 ' + row.id + ' ' + key)
    assert(row.events.length === call.sequence, '事件数量与画布不符')
    const result = outcome(row)
    if (result.taskId) {
      assert(call.taskId, '画布缺少可核对的任务归属 ' + row.id)
      assert(result.taskId === call.taskId, '任务编号与画布不符 ' + row.id)
    }
    records.push({ ...result, depth })
    for (const { id } of row.childInvocations) {
      assert(!seen.has(id), '调用关联重复或成环')
      seen.add(id)
      const child = await read(id)
      assert(child.id === id && child.spaceId === root.spaceId, '下游记录或空间不符')
      assert(
        child.parentInvocationId === row.id && child.caller === 'agent:' + row.targetId,
        '父子调用身份不符',
      )
      // 委托已由网关独立核验。追踪头只用于核对每跳，丢失时也要继续验收后续记录。
      if (
        !row.traceId ||
        !row.spanId ||
        child.traceId !== row.traceId ||
        child.parentSpanId !== row.spanId ||
        !child.spanId ||
        child.spanId === row.spanId
      )
        interrupted.push(child.id)
      pending.push({ row: child, depth: depth + 1 })
    }
  }
  for (const call of snapshot)
    if (call.parentInvocationId && seen.has(call.parentInvocationId))
      assert(seen.has(call.id), '调用详情遗漏画布中的下游调用 ' + call.id)

  const tasks = records.filter((item) => sends(item.row))
  const byMessage = new Map(tasks.map((item) => [item.messageId, item]))
  assert(byMessage.size === tasks.length, '业务调用消息 ID 重复')
  const byId = new Map(tasks.map((item) => [item.row.id, item]))
  const unknown = new Set<string>()
  for (const item of tasks) {
    assert(new Set(item.calls.map((c) => c.messageId)).size === item.calls.length, '重复委托回执')
    const parent = item.row.parentInvocationId && byId.get(item.row.parentInvocationId)
    if (parent && completed(item.row) && completed(parent.row)) {
      const expected = new Set([item.messageId, ...item.calls.map((r) => r.messageId)])
      for (const call of parent.calls) expected.delete(call.messageId)
      assert(!expected.size, '成果未完整汇总已完成的下游委托 ' + item.row.id)
    }
    for (const receipt of item.calls) {
      const child = byMessage.get(receipt.messageId)
      if (!child && !receipt.taskId && receipt.state !== 'TASK_STATE_COMPLETED') {
        unknown.add(receipt.messageId)
        continue
      }
      assert(child && child.row.parentInvocationId, '委托回执缺少对应的网关调用')
      assert(
        receipt.parentMessageId === byId.get(child.row.parentInvocationId)?.messageId &&
          child.row.caller === 'agent:' + receipt.caller &&
          child.row.targetId === receipt.target &&
          (!receipt.taskId || receipt.taskId === child.taskId),
        '委托回执与网关不一致',
      )
      if (completed(child.row) || receipt.state === 'TASK_STATE_COMPLETED')
        assert(
          completed(child.row) &&
            receipt.state === child.row.taskState &&
            receipt.taskId === child.taskId,
          '委托完成状态与网关不一致',
        )
    }
  }
  return { records, tasks, unknown: unknown.size, interrupted }
}

type Task = Awaited<ReturnType<typeof audit>>['tasks'][number]

export function metrics(tasks: Task[]) {
  const finished = tasks.filter((item) => completed(item.row))
  const children = new Map<string, Set<string>>()
  let repeats = 0
  for (const { row } of finished) {
    if (!row.parentInvocationId) continue
    const targets = children.get(row.parentInvocationId) ?? new Set<string>()
    if (targets.has(row.targetId)) repeats++
    targets.add(row.targetId)
    children.set(row.parentInvocationId, targets)
  }
  return {
    depth: Math.max(0, ...finished.map((item) => item.depth)),
    branches: Math.max(0, ...Array.from(children.values(), (targets) => targets.size)),
    repeats,
  }
}

export function verifyDeliverables(
  scenario: ScenarioName,
  tasks: Task[],
  id: (role: Role) => string,
) {
  const [root] = tasks
  assert(root.row.targetId === id(scenarios[scenario].role), '入口与所选场景不符')
  const output = root.output.split('\n检索来源\n')[0]
  const done = (role: Role) =>
    tasks.filter((item) => item.row.targetId === id(role) && completed(item.row))
  if (scenario === 'report') {
    const { depth, branches } = metrics(tasks)
    assert(depth >= 2 && branches >= 2, '本次未观察到已完成的多级、多分支委托')
  }
  if (scenario === 'report' || scenario === 'conflict') {
    assert(done('review').length, '没有独立评审成果')
    if (scenario === 'conflict') {
      const reviews = done('review')
      assert(
        reviews.some((first) =>
          reviews.some(
            (next) =>
              !!first.row.finishedAt &&
              first.row.finishedAt <= next.row.startedAt &&
              first.row.id !== next.row.id &&
              first.text !== next.text &&
              first.output !== next.output,
          ),
        ),
        '缺少提交不同材料的两轮已完成评审',
      )
    }
    assert(
      /审稿|评审|审阅|审查|复核/.test(output) && /修[改订]|调整|回应|改写/.test(output),
      '请核对审稿回应',
    )
  }
  if (scenario === 'report' || scenario === 'bilingual') {
    assert(/(?:[a-zA-Z]+[ ,().-]+){10}/.test(output), '请核对英文摘要')
  }
  if (scenario === 'report' || scenario === 'data' || scenario === 'review') {
    const charts = (scenario === 'data' ? [x] : [x, y]).map((values) => stats(values).chart)
    assert(
      done('data').some((item) =>
        charts.some((chart) => item.output.replace(/[ \t]+/g, ' ').includes(chart)),
      ),
      '统计成果未匹配原始样本的频数分布',
    )
    if (scenario === 'data') {
      // 回答可能引用工具的图并重新对齐空格。每份图的分组、长度和计数都应一致。
      const normalized = output.replace(/[ \t]+/g, ' ')
      assert(
        !normalized.replaceAll(charts[0], '').includes('█'),
        '核算结果中包含额外的未核验频数图',
      )
    }
    const values = (output.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
    for (const expected of [mean(x), mean(y), sampleCorrelation(x, y)]) {
      assert(
        values.some((value) => Math.abs(value - expected) < 0.00051),
        '结果缺少复算值 ' + expected.toFixed(3),
      )
    }
  }
}

export async function verifySources(root: Task, scenario: ScenarioName) {
  const verified = []
  const limit = scenarios[scenario].dois
  const ids = new Set(root.sources.map(({ doi }) => doi.toLowerCase()))
  const requested = scenarios[scenario].text.toLowerCase().match(/10\.\d{4,9}\/[a-z0-9./_-]+/g)
  for (const doi of requested ?? ids) {
    if (
      !ids.has(doi) ||
      !/^10\.\d{4,9}\/\S+$/.test(doi) ||
      !root.output.toLowerCase().includes(doi)
    )
      continue
    await delay(1200)
    try {
      const response = await fetch('https://api.crossref.org/works/' + encodeURIComponent(doi), {
        redirect: 'error',
        signal: AbortSignal.timeout(14000),
      })
      if (response.ok && (await response.json()).message.DOI.toLowerCase() === doi)
        verified.push(doi)
    } catch {
      console.warn('Crossref 核验暂不可用', doi)
    }
    if (verified.length >= limit) break
  }
  console.log('Crossref 已核验', verified)
  assert(verified.length >= limit, '可核实的 DOI 少于 ' + limit + ' 条。可用 --verify 复核原任务')
}
