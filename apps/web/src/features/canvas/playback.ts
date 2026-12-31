import { failed, type Item, type TaggedCall, type Range } from './model'

export type Frame = Item & { time: number; sequence: number; final: boolean }
export type Moment = { at: number; index: number }
type Segment = { start: number; end: number; until: number; duration: number }
export type Cursor = Moment & { segment?: Segment }

export function windowCalls(calls: TaggedCall[], range: Range) {
  const entries = new Map<string, TaggedCall>()
  for (const c of calls) {
    const start = Date.parse(c.startedAt)
    if (start >= range.from && start < (range.to ?? Infinity)) entries.set(c.id, c)
  }
  return entries
}

// 播放游标指向事件，时刻可停在相邻事件之间。同一毫秒按稳定的调用编号、帧序号逐条定位。
export function frames(calls: TaggedCall[], range: Range) {
  const events: Frame[] = []
  for (const call of calls) {
    if (Date.parse(call.startedAt) < range.from) continue
    function add(time: number, sequence: number, final: boolean) {
      if (time < range.from || time >= (range.to ?? Infinity)) return
      const kind = sequence === 1 ? '请求' : final && failed(call) ? '异常' : '响应'
      const key = call.id + (sequence === 1 ? '/1' : '/2')
      events.push({ time, call, at: new Date(time).toISOString(), kind, sequence, key, final })
    }
    add(Date.parse(call.startedAt), 1, false)
    if (!call.responseAt) continue
    const response = Date.parse(call.responseAt)
    const times = call.frameTimes ?? []
    const disconnected = call.status === 'DISCONNECTED'
    for (const [i, time] of times.entries())
      add(time, i + 2, !disconnected && i === times.length - 1)
    if (!times.length || disconnected)
      add(response, Math.max(2, call.sequence + Number(disconnected)), true)
  }
  return events.sort(
    (a, b) => a.time - b.time || a.call.id.localeCompare(b.call.id) || a.sequence - b.sequence,
  )
}

// 详情中的分片用序号精确匹配。画布把回复合并为一项，定位到当时已看到的最后一帧。
export type FrameTarget = { id: string; replay: number | 'last'; complete?: boolean }
export function locateFrame(events: Frame[], target: Item | FrameTarget) {
  if ('replay' in target)
    return events.findLastIndex(
      (event) =>
        event.call.id === target.id &&
        (target.replay === 'last'
          ? !target.complete || (event.final && event.call.status !== 'RUNNING')
          : event.sequence === target.replay),
    )
  return events.findLastIndex(
    (event) =>
      event.key === target.key &&
      event.at === target.at &&
      (event.sequence <= Math.max(2, target.call.sequence) ||
        (event.final && target.call.status === 'DISCONNECTED')),
  )
}

export function seekTime(events: Frame[], at: number): Moment {
  let lo = 0,
    hi = events.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (events[mid].time <= at) lo = mid + 1
    else hi = mid
  }
  return { at, index: lo - 1 }
}

export function seekEvent(events: Frame[], index: number): Moment {
  return { at: events[index].time, index }
}

// 合并回复展示，播放进度只允许已发生的步骤变为完成或异常。
export function through(events: Frame[], index: number) {
  const entries = new Map<string, TaggedCall>()
  const latest = new Map<string, Frame>()
  for (let i = 0; i <= index; i++) latest.set(events[i].call.id, events[i])
  for (const { call, sequence, at, final } of latest.values()) {
    if (final) {
      const cutoff = events[index].at
      const update =
        call.update?.responseAt && call.update.responseAt <= cutoff ? call.update : undefined
      const issue =
        call.issue?.responseAt && call.issue.responseAt <= cutoff ? call.issue : undefined
      entries.set(
        call.id,
        update === call.update && issue === call.issue ? call : { ...call, update, issue },
      )
      continue
    }
    entries.set(call.id, {
      ...call,
      status: 'RUNNING',
      sequence,
      taskState: null,
      responseAt: sequence === 1 ? null : at,
      update: undefined,
      issue: undefined,
    })
  }
  return entries
}

export function play(
  events: Frame[],
  moment: Moment,
  speed: number,
  skip: boolean,
  now: number,
): Cursor {
  const { at, index } = moment
  const next = events[index + 1]
  if (!next) return { at, index }
  const gap = next.time - at
  const span = skip && gap > 3000 ? 1000 : gap
  // 极密集的帧仍至少显示一次，逐步操作始终能精确落到同毫秒的每个事件。
  const duration = Math.max(48, Math.max(150, span) / speed)
  return { at, index, segment: { start: now, end: now + duration, until: at + span, duration } }
}

export function playTime(cursor: Cursor, now: number) {
  const { at, segment } = cursor
  if (!segment) return at
  const fraction = Math.max(0, Math.min(1, (now - segment.start) / segment.duration))
  return at + Math.floor((segment.until - at) * fraction)
}
