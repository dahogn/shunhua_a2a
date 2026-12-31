import { translate } from '../../i18n'
import type { ActivityCall, AgentChange } from '@shunhua/contracts'
import { failed, target, type TimeWindow } from './model'

type Bucket = TimeWindow & { total: number; errors: number }

// 变更不计入调用密度。缩小时合并相邻标记，仍可查阅每一次变更。
export function changeMarkers(
  changes: AgentChange[] | undefined,
  { from, to }: TimeWindow,
  width: number,
  conversationCalls?: ActivityCall[],
) {
  const groups: { x: number; items: AgentChange[] }[] = []
  if (!changes?.length) return groups
  const targets = conversationCalls && new Set(conversationCalls.map((call) => call.targetId))
  const ordered = changes.toSorted((a, b) => Date.parse(a.detectedAt) - Date.parse(b.detectedAt))
  for (const change of ordered) {
    const at = Date.parse(change.detectedAt)
    if (at < from || at >= to || (targets && !targets.has(change.targetId))) continue
    const x = ((at - from) / (to - from)) * width
    const last = groups.at(-1)
    if (last && x - last.x < 20) last.items.push(change)
    else groups.push({ x, items: [change] })
  }
  return groups
}

const automatic = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600,
  1200, 1800, 3600, 7200, 14400, 21600, 43200, 86400,
]

export function intervalLabel(seconds: number) {
  if (seconds < 1) return Math.round(seconds * 1000) + translate(' 毫秒')
  if (seconds % 86400 === 0) return seconds / 86400 + translate(' 天')
  if (seconds % 3600 === 0) return seconds / 3600 + translate(' 小时')
  if (seconds % 60 === 0) return seconds / 60 + translate(' 分钟')
  return seconds + translate(' 秒')
}

// 每个时间格预留约 12 像素。按观察范围而非非空柱数选择粒度，空闲时段也占位。
export function autoSeconds(spanMs: number, width: number) {
  const minimum = spanMs / 1000 / Math.max(1, Math.floor(width / 12))
  return automatic.find((step) => step >= minimum) ?? Math.ceil(minimum / 86400) * 86400
}

export function barWidth(slot: number) {
  return Math.min(18, slot, Math.max(1, Math.floor(slot * 0.72)))
}

function startOfBucket(at: number, midnight: number, step: number) {
  return midnight + Math.floor((at - midnight) / step) * step
}

// 对齐自然刻度，平移时刻度随同一时刻移动。
export function timeTicks(from: number, to: number, seconds: number, width: number) {
  if (!width) return []
  const step = Math.round(seconds * 1000)
  const span = to - from
  const gap = span >= 86400000 || span < 10000 ? 108 : 76
  const stride = Math.max(1, Math.ceil(((span / step) * gap) / width))
  const first = startOfBucket(from, new Date(from).setHours(0, 0, 0, 0), stride * step)
  const ticks = []
  for (let at = first; at < to; at += stride * step) {
    const x = ((at - from) / span) * width
    if (x >= gap / 2 && width - x >= gap / 2) ticks.push({ start: at, x })
  }
  return ticks
}

// 以观察起日的本地零点对齐。只存非空桶，历史跨度不会决定内存用量。
export function histogram(calls: ActivityCall[], from: number, to: number, seconds: number) {
  const midnight = new Date(from).setHours(0, 0, 0, 0)
  const step = Math.round(seconds * 1000)
  const bins = new Map<number, Bucket>()
  for (const call of calls) {
    const at = Date.parse(call.startedAt)
    if (at < from || at >= to) continue
    const start = startOfBucket(at, midnight, step)
    let bucket = bins.get(start)
    if (!bucket) {
      bucket = { from: Math.max(from, start), to: Math.min(to, start + step), total: 0, errors: 0 }
      bins.set(start, bucket)
    }
    bucket.total++
    if (failed(call)) bucket.errors++
  }
  return [...bins.values()].sort((a, b) => a.from - b.from)
}

export function statistics(calls: ActivityCall[], range: TimeWindow) {
  let total = 0,
    errors = 0
  const agents = new Set<string>()
  for (const call of calls) {
    const at = Date.parse(call.startedAt)
    if (at < range.from || at >= range.to) continue
    total++
    if (failed(call)) errors++
    agents.add(target(call))
    if (!call.clientOnly && call.caller.startsWith('agent:')) agents.add(call.caller)
  }
  return { total, errors, agents: agents.size }
}

// 以命中柱中最近的请求为锚点，合并重叠调用和相隔不超过 3 秒的活动。
// 与显示粒度解耦，避免缩小时整天的活动因落在同一根柱上被当成一个片段。
export function activity(calls: ActivityCall[], bin: TimeWindow, at: number) {
  const intervals = calls
    .map((c) => {
      const from = Date.parse(c.startedAt)
      return { from, to: Math.max(from, c.responseAt ? Date.parse(c.responseAt) : from) + 1 }
    })
    .sort((a, b) => a.from - b.from)
  let closest = Infinity
  let current: TimeWindow | undefined
  let chosen: TimeWindow | undefined
  for (const call of intervals) {
    if (!current || call.from - current.to >= 3000) current = call
    else current.to = Math.max(current.to, call.to)
    const distance = Math.abs(call.from - at)
    if (call.from >= bin.from && call.from < bin.to && distance < closest) {
      chosen = current
      closest = distance
    }
  }
  return chosen
}
