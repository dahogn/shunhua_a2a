import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from 'react'
import type { TimeWindow } from './model'
import { covers, editWindow, pan, zoom, type Edit } from './time'

type Gesture = {
  action: Edit | 'pan' | 'create'
  x: number
  left: number
  width: number
  moving: boolean
  view: TimeWindow
  selection?: TimeWindow
}
type Props = {
  viewport: TimeWindow
  selection?: TimeWindow
  explore: (window: TimeWindow) => void
  select: (window: TimeWindow, play?: boolean) => void
  seek: (at: number) => void
  segment: (at: number) => TimeWindow | undefined
  pause: () => void
  now: number
}

function timeAt(view: TimeWindow, ratio: number) {
  return view.from + Math.round(Math.max(0, Math.min(1, ratio)) * (view.to - view.from))
}

export function useTrack({
  viewport,
  selection,
  explore,
  select,
  seek,
  segment,
  pause,
  now,
}: Props) {
  const track = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture>(null)
  const click = useRef<{ timer: number; x: number }>(null)
  const [hover, point] = useState<number>()
  const [draft, preview] = useState<TimeWindow>()
  const [locked, lock] = useState<TimeWindow>()
  const view = locked ?? viewport

  function cancelClick() {
    if (click.current) clearTimeout(click.current.timer)
    click.current = null
  }
  useEffect(() => cancelClick, [selection])
  const wheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault()
    if (gesture.current || locked) return
    cancelClick()
    point(undefined)
    const { left, width } = track.current!.getBoundingClientRect()
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? width : 1
    const limit = Math.max(now + 1, Date.now(), view.to)
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const delta = ((e.deltaX || e.deltaY) * scale * (view.to - view.from)) / width
      explore(pan(view, delta, limit))
    } else {
      const factor = Math.exp(Math.max(-1, Math.min(1, e.deltaY * scale * 0.003)))
      explore(zoom(view, (e.clientX - left) / width, factor, limit))
    }
  })
  useEffect(() => {
    const el = track.current!
    const scroll = (event: WheelEvent) => wheel(event)
    el.addEventListener('wheel', scroll, { passive: false })
    return () => el.removeEventListener('wheel', scroll)
  }, [])

  function start(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || gesture.current) return
    const target = e.target as Element
    if (target.closest('input')) return
    const { left, width } = e.currentTarget.getBoundingClientRect()
    const handle = target.closest<HTMLElement>('[data-edit]')?.dataset.edit as Edit | undefined
    const action =
      e.shiftKey || target.closest('[data-ruler]')
        ? 'pan'
        : e.altKey || (handle === 'move' && selection && covers(selection, view))
          ? 'create'
          : (handle ?? 'create')
    gesture.current = { x: e.clientX, left, width, view, selection, action, moving: false }
    e.currentTarget.setPointerCapture(e.pointerId)
    if (action !== 'pan') lock(view)
    point(undefined)
  }
  function update(g: Gesture, x: number) {
    if (!g.moving && Math.abs(x - g.x) < 4) return
    if (!g.moving && g.action !== 'pan') pause()
    g.moving = true
    cancelClick()
    const { action, view, width, left, selection } = g
    const delta = Math.round(((x - g.x) * (view.to - view.from)) / width)
    if (action === 'pan') {
      explore(pan(view, -delta, Math.max(now + 1, Date.now(), view.to)))
      return
    }
    if (action !== 'create' && selection) return editWindow(view, selection, action, delta)
    const a = timeAt(view, (g.x - left) / width)
    const b = timeAt(view, (x - left) / width)
    if (a !== b) return { from: Math.min(a, b), to: Math.max(a, b) }
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary) return
    if (gesture.current) preview(update(gesture.current, e.clientX))
    else if (!locked && e.pointerType === 'mouse') {
      const { left, width } = e.currentTarget.getBoundingClientRect()
      point((e.clientX - left) / width)
    }
  }
  function cancel() {
    gesture.current = null
    lock(undefined)
    preview(undefined)
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current
    if (!g || !e.isPrimary) return
    const result = update(g, e.clientX)
    cancel()
    if (result) {
      explore(g.view)
      select(result)
    }
    if (g.moving || e.shiftKey) return
    // 等待第二击，避免先跳转、切换面板再识别片段。
    const at = timeAt(g.view, (g.x - g.left) / g.width)
    if (click.current && Math.abs(click.current.x - g.x) < 5) {
      cancelClick()
      const range = segment(at)
      if (range) {
        explore(g.view)
        select(range, true)
      } else seek(at)
      return
    }
    cancelClick()
    click.current = {
      x: g.x,
      timer: window.setTimeout(() => {
        click.current = null
        seek(at)
      }, 240),
    }
  }

  return {
    view,
    draft,
    hover,
    lock,
    handlers: {
      ref: track,
      onPointerDown: start,
      onPointerMove: move,
      onPointerUp: finish,
      onPointerLeave: () => point(undefined),
      onLostPointerCapture: cancel,
      onPointerCancel: cancel,
    },
  }
}
