import { terminalTaskStates, type CanvasCall } from '@shunhua/contracts'

type Pair = Pick<CanvasCall, 'caller' | 'targetId'>
export const target = (call: Pair) => 'agent:' + call.targetId
export const linkId = (call: Pair) => call.caller + '/' + call.targetId
export const failed = (c: Pick<CanvasCall, 'status'>) => c.status !== 'OK' && c.status !== 'RUNNING'
export type Participant = {
  id: string
  name: string
  iconUrl?: string
  role: '个人用户' | '智能体' | '外部 Client'
  total: number
}
export type Link = Pair & { name: string; total: number; failed: number; running: boolean }
export type Range = { from: number; to?: number }
export type TimeWindow = Required<Range>

export function graph<T extends CanvasCall>(entries: Map<string, T>, icons?: Map<string, string>) {
  const calls = [...entries.values()]
  const people = new Map<string, Participant>()
  const links = new Map<string, Link>()
  let errors = 0
  for (const c of calls) {
    const id = target(c)
    const client = people.get(c.caller)
    people.set(c.caller, {
      id: c.caller,
      name: c.callerName,
      iconUrl: icons?.get(c.caller),
      role: c.caller.startsWith('user:')
        ? '个人用户'
        : c.clientOnly && client?.role !== '智能体'
          ? '外部 Client'
          : '智能体',
      total: (client?.total ?? 0) + 1,
    })
    people.set(id, {
      id,
      name: c.targetName,
      iconUrl: icons?.get(id),
      role: '智能体',
      total: (people.get(id)?.total ?? 0) + Number(id !== c.caller),
    })
    const key = linkId(c)
    const link = links.get(key) ?? {
      caller: c.caller,
      targetId: c.targetId,
      name: c.callerName + ' → ' + c.targetName,
      total: 0,
      failed: 0,
      running: false,
    }
    link.total++
    if (c.status === 'RUNNING') link.running = true
    if (failed(c)) {
      link.failed++
      errors++
    }
    links.set(key, link)
  }
  return { calls, people, links, errors }
}

export function matches(call: CanvasCall, selected: string) {
  return call.caller === selected || target(call) === selected || linkId(call) === selected
}

export type Tag = {
  key: string
  kind: 'Context' | 'Task'
  label: string
  id: string
  color?: number
}
export type TaggedCall = CanvasCall & {
  tags: Tag[]
  update?: CanvasCall
  issue?: CanvasCall
}
export type View = '业务视图' | '协议视图'
export const business = (method: string) =>
  method === 'SendMessage' || method === 'SendStreamingMessage'

// 任务标签已按空间、身份和目标隔离。续答后，后续操作只附在新一轮上。
export function visibleCalls(entries: Map<string, TaggedCall>, view: View) {
  if (view === '协议视图') return entries
  const visible = new Map<string, TaggedCall>()
  const turns = new Map<string, TaggedCall>()
  const ordered = [...entries.values()].sort(
    (a, b) =>
      a.startedAt.localeCompare(b.startedAt) ||
      Number(business(b.method)) - Number(business(a.method)),
  )
  for (const call of ordered) {
    const key = call.tags.find((tag) => tag.kind === 'Task')?.key
    if (business(call.method)) {
      const turn = { ...call }
      visible.set(call.id, turn)
      if (key) turns.set(key, turn)
      continue
    }
    const turn = key && turns.get(key)
    if (!turn || !call.responseAt || call.method === 'ListTasks') continue
    if (call.status === 'ERROR' || call.status === 'DISCONNECTED') {
      if (!turn.issue || call.responseAt > turn.issue.responseAt!) turn.issue = call
      continue
    }
    const latest = turn.update ?? turn
    if (!call.taskState || (latest.taskState && terminalTaskStates.has(latest.taskState))) continue
    if (
      !latest.responseAt ||
      call.responseAt >= latest.responseAt ||
      terminalTaskStates.has(call.taskState)
    )
      turn.update = call
  }
  return visible
}
export type Filter = { key: string; label: string }
export type Kind = '全部' | '请求' | '响应' | '异常'
export type Item = { call: TaggedCall; kind: Exclude<Kind, '全部'>; at: string; key: string }

// 每次打开空间的拓扑时创建一个编号表。切换时间、重连、筛选都保留已分配的别名。
export function aliases(space: string) {
  const maps = { Context: new Map<string, Tag>(), Task: new Map<string, Tag>() }
  return (call: CanvasCall): TaggedCall => {
    const tags: Tag[] = []
    for (const name of ['Context', 'Task'] as const) {
      const id = name === 'Context' ? call.contextId : call.taskId
      if (!id) continue
      const map = maps[name]
      const key = JSON.stringify([space, call.caller, call.targetId, name, id])
      const tag = map.get(key) ?? {
        key,
        kind: name,
        id,
        label: name + ' ' + String(map.size + 1).padStart(2, '0'),
        color: name === 'Context' ? map.size : undefined,
      }
      map.set(key, tag)
      tags.push(tag)
    }
    return { ...call, tags }
  }
}

// 只沿网关确认的上游关系扩展选中调用。子调用可能先于上游出现在快照里。
function descendants(calls: TaggedCall[], id: string) {
  const children = new Map<string, string[]>()
  for (const call of calls) {
    const parent = call.parentInvocationId
    if (!parent) continue
    const group = children.get(parent) ?? []
    group.push(call.id)
    children.set(parent, group)
  }
  const selected = new Set([id])
  for (const current of selected)
    for (const child of children.get(current) ?? []) selected.add(child)
  return selected
}

export function messages(calls: TaggedCall[], filter: Filter | undefined, kind: Kind) {
  const rows: Item[] = []
  const branch = filter?.key.startsWith('call:')
    ? descendants(calls, filter.key.slice(5))
    : undefined
  for (const call of calls) {
    if (
      filter &&
      !matches(call, filter.key) &&
      !call.tags.some((t) => t.key === filter.key) &&
      !branch?.has(call.id)
    )
      continue
    if (kind === '全部' || kind === '请求')
      rows.push({ call, kind: '请求', at: call.startedAt, key: call.id + '/1' })
    const reply = failed(call) ? '异常' : '响应'
    if (call.responseAt && (kind === '全部' || kind === reply))
      rows.push({ call, kind: reply, at: call.responseAt, key: call.id + '/2' })
  }
  return rows.sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key))
}
