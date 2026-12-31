import type { Range, TimeWindow } from './model'

export const local = (t: number) =>
  new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, -1)

export function clock(t: number, span: number) {
  const time = local(t)
  if (span < 10000) return time.slice(11)
  return span >= 86400000 ? time.slice(5, 16).replace('T', ' ') : time.slice(11, 19)
}

export function covers(outer: Range, inner: TimeWindow) {
  return outer.from <= inner.from && (outer.to ?? Infinity) >= inner.to
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))

export function pan({ from, to }: TimeWindow, delta: number, now: number): TimeWindow {
  const shift = clamp(Math.round(delta), -from, now - to)
  return { from: from + shift, to: to + shift }
}

// 鼠标下的时刻保持不动，只有触及时间边界时才平移整段视野。
export function zoom(view: TimeWindow, ratio: number, factor: number, now: number): TimeWindow {
  const span = view.to - view.from
  const next = clamp(Math.round(span * factor), Math.min(100, span), Math.max(span, 31 * 86400000))
  const from = clamp(view.from + Math.round((span - next) * ratio), 0, now - next)
  return { from, to: from + next }
}

export type Edit = 'from' | 'to' | 'move'

export function editWindow(view: TimeWindow, selection: TimeWindow, edit: Edit, delta: number) {
  const { from, to } = selection
  // 已移出视口的边界仍保留实际时间。移动时始终保持选区长度。
  const left = Math.min(view.from, from)
  const right = Math.max(view.to, to)
  if (edit === 'from') return { from: clamp(from + delta, left, to - 1), to }
  if (edit === 'to') return { from, to: clamp(to + delta, from + 1, right) }
  const shift = clamp(delta, left - from, right - to)
  return { from: from + shift, to: to + shift }
}
