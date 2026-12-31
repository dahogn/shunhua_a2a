import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, type NodeChange, type XYPosition, type Rect } from '@xyflow/react'
import { extend, firstRing, height, snap, width, type Positions } from './layout'
import { target, type Link } from './model'

type Drag = { id: string; position: XYPosition }
const duration = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220)

export function useLayout(ids: string[], links: Link[], visible: string[]) {
  const flow = useReactFlow()
  const container = useRef<HTMLDivElement>(null)
  const [fixed, setFixed] = useState<Positions>(() => new Map())
  const [drag, move] = useState<Drag>()
  const [bounds, setBounds] = useState<Rect>()
  const framed = !!bounds
  const manual = useRef(false)
  const animation = useRef(0)
  const cells = useMemo(() => extend(fixed, ids, links, bounds), [fixed, ids, links, bounds])
  useLayoutEffect(() => {
    if (cells !== fixed) setFixed(cells)
  }, [cells, fixed])
  const positions = useMemo(
    () => (drag ? new Map(cells).set(drag.id, drag.position) : cells),
    [drag, cells],
  )

  function fit(keys: string[], animate = false) {
    if (!container.current || !keys.length) return
    const w = container.current.clientWidth,
      h = container.current.clientHeight
    if (!w || !h) return
    const points = keys.map((id) => cells.get(id)!)
    const left = Math.min(...points.map((p) => p.x)),
      right = Math.max(...points.map((p) => p.x)) + width
    const loop = links.some((l) => l.caller === target(l))
    const top = Math.min(...points.map((p) => p.y)) - (loop ? 38 : 0)
    const bottom = Math.max(...points.map((p) => p.y)) + height
    const compact = w < 530
    // 从一对参与者开始时预留一圈邻位。小窗口也能在保持视角的同时避开底栏。
    const reserve = !framed && keys.length <= 2
    const room = Math.max(0.4, Math.min((w - 34) / firstRing.width, (h - 90) / firstRing.height))
    const zoom = Math.max(
      0.08,
      Math.min(
        1.12,
        reserve ? room : Infinity,
        (w - (compact ? 16 : 36)) / (right - left),
        Math.max(64, h - (compact ? 86 : 100)) / (bottom - top),
      ),
    )
    const view = {
      zoom,
      x: w / 2 - ((left + right) * zoom) / 2,
      y: h / 2 - 8 - ((top + bottom) * zoom) / 2,
    }
    void flow.setViewport(view, { duration: animate ? duration() : 0 })
    setBounds({
      x: (16 - view.x) / zoom,
      y: (36 - view.y) / zoom,
      width: (w - 32) / zoom,
      height: (h - 88) / zoom,
    })
    manual.current = false
  }

  // 首次定位只进行一次。增量、回放和局部筛选共用坐标，不调用视口 API。
  useLayoutEffect(() => {
    if (!framed && flow.viewportInitialized && ids.length) fit(ids)
  }, [flow.viewportInitialized, framed, ids])
  const resize = useEffectEvent((dx: number, dy: number, rotate: boolean) => {
    if (!framed || !flow.viewportInitialized) return
    if (
      rotate ||
      (!manual.current && container.current!.clientWidth < 520 && (dx !== 0 || dy < -30))
    ) {
      fit(ids)
      return
    }
    if (manual.current) return
    const view = flow.getViewport()
    void flow.setViewport({ ...view, x: view.x + dx / 2, y: view.y + dy / 2 })
  })
  useEffect(() => {
    const frame = container.current!
    let w = frame.clientWidth,
      h = frame.clientHeight
    const observer = new ResizeObserver(() => {
      const nw = frame.clientWidth,
        nh = frame.clientHeight
      if (nw && nh && (w !== nw || h !== nh)) {
        resize(nw - w, nh - h, w < 520 !== nw < 520)
        w = nw
        h = nh
      }
    })
    observer.observe(frame)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(animation.current)
    }
  }, [])

  function finish({ id, position }: Drag) {
    cancelAnimationFrame(animation.current)
    const end = snap(cells, id, position)
    setFixed((old) => new Map(old).set(id, end))
    if (!duration()) return move(undefined)
    const start = performance.now()
    function step(now: number) {
      const t = Math.max(0, 1 - (now - start) / 145) ** 3
      if (!t) return move(undefined)
      move({
        id,
        position: { x: end.x + (position.x - end.x) * t, y: end.y + (position.y - end.y) * t },
      })
      animation.current = requestAnimationFrame(step)
    }
    step(start)
  }
  return {
    flow,
    container,
    positions,
    framed,
    manual,
    change: (changes: NodeChange[]) => {
      for (const c of changes) {
        if (c.type !== 'position' || !c.position) continue
        if (c.dragging) {
          cancelAnimationFrame(animation.current)
          move({ id: c.id, position: c.position })
        } else if (c.dragging === undefined) finish({ id: c.id, position: c.position })
      }
    },
    finish,
    locate: (id: string) => {
      const p = positions.get(id)
      if (!p) return
      manual.current = true
      void flow.setCenter(p.x + width / 2, p.y + height / 2, {
        zoom: Math.max(1, flow.getZoom()),
        duration: duration(),
      })
    },
    fit: () => fit(visible, true),
  }
}
