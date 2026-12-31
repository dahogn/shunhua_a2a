import {
  getSmartEdge,
  svgDrawSmoothLinePath,
  type SVGDrawFunction,
} from '@tisoap/react-flow-smart-edge'
import { Position, type XYPosition as Point } from '@xyflow/react'
import { center, type Positions } from './layout'
import { linkId, target, type Link } from './model'

export type WirePath = { path: string; arrow: number }
const xy = (p: Point) => p.x + ' ' + p.y
const middle = (p: Point) => ({ x: p.x + center.x, y: p.y + center.y })

// 从头像中心沿曲线切向投到六边形边界，拖动跨过上下、左右分界时接点也连续移动。
function anchor(p: Point, control: Point) {
  const dx = control.x - p.x,
    dy = control.y - p.y
  const side = Math.max(Math.abs(dx), Math.abs(dx) / 2 + (Math.sqrt(3) * Math.abs(dy)) / 2, 1)
  return { x: p.x + (dx * 38) / side, y: p.y + (dy * 38) / side }
}

function direction(p: Point, q: Point) {
  return Math.abs(q.x - p.x) > Math.abs(q.y - p.y)
    ? q.x > p.x
      ? Position.Right
      : Position.Left
    : q.y > p.y
      ? Position.Bottom
      : Position.Top
}

function curve(a: Point, b: Point, bend: number) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const q = {
    x: (a.x + b.x) / 2 - ((b.y - a.y) / len) * bend * 2,
    y: (a.y + b.y) / 2 + ((b.x - a.x) / len) * bend * 2,
  }
  const start = anchor(a, q),
    end = anchor(b, q)
  function at(t: number) {
    const u = 1 - t
    return {
      x: u * u * start.x + 2 * u * t * q.x + t * t * end.x,
      y: u * u * start.y + 2 * u * t * q.y + t * t * end.y,
    }
  }
  return { start, end, at, path: 'M ' + xy(start) + ' Q ' + xy(q) + ' ' + xy(end) }
}

function blocked(p: Point, obstacle: Point) {
  const dx = Math.abs(p.x - obstacle.x),
    dy = p.y - obstacle.y
  return dx * dx + dy * dy < 46 ** 2 || (dx < 56 && dy > 36 && dy < 72)
}

function loop(a: Point) {
  return {
    path: 'M ' + xy({ x: a.x - 24, y: a.y - 29 }) + ' c -46 -58 94 -58 48 0',
    arrow: 0.6,
  }
}

// 网格只负责避障。按较宽的间距取控制点，将相邻的小折角合成连续弧线。
const smooth: SVGDrawFunction = (start, end, path) =>
  svgDrawSmoothLinePath(
    start,
    end,
    path.filter((_, i) => i % 4 === 2),
  )

function route(a: Point, b: Point, paired: boolean, obstacles: Point[], arrows: Point[]): WirePath {
  const distance = Math.hypot(a.x - b.x, a.y - b.y)
  const base = paired ? 11 : 0
  const direct = curve(a, b, base)
  const bends =
    distance < 90
      ? [base]
      : paired
        ? [base, 26, 47, 68, 92, -34, -58, -82]
        : [base, 26, -26, 47, -47, 68, -68, 92, -92]
  // 优先短弧，双向分居法线两侧。遮挡判定只看曲线经过的部分。
  for (const bend of bends) {
    const c = bend === base ? direct : curve(a, b, bend)
    const steps = Math.min(64, Math.ceil(distance / 12))
    let clear = true
    for (let i = 1; i < steps; i++) {
      const p = c.at(i / steps)
      if (obstacles.some((o) => blocked(p, o))) {
        clear = false
        break
      }
    }
    if (!clear) continue
    const spots = [0.68, 0.56, 0.8, 0.42, 0.3]
    const arrow =
      spots.find((t) => {
        const p = c.at(t)
        return (
          !blocked(p, a) &&
          !blocked(p, b) &&
          arrows.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 23)
        )
      }) ?? 0.6
    arrows.push(c.at(arrow))
    return { path: c.path, arrow }
  }
  // 密集、手动摆放的图可能需要多个弯。只在单段曲线被挡时交给网格寻路。
  const { start, end } = direct
  const smart = getSmartEdge({
    sourceX: start.x,
    sourceY: start.y,
    targetX: end.x,
    targetY: end.y,
    sourcePosition: direction(a, b),
    targetPosition: direction(b, a),
    nodes: obstacles.map((p, i) => ({
      id: String(i),
      data: {},
      position: { x: p.x - 42, y: p.y - 43 },
      measured: { width: 84, height: 110 },
    })),
    options: { gridRatio: 8, nodePadding: 9, drawEdge: smooth },
  })
  return { path: smart instanceof Error ? direct.path : smart.svgPathString, arrow: 0.65 }
}

export function wireRoutes(positions: Positions, links: Link[]) {
  const points = new Map([...positions].map(([id, p]) => [id, middle(p)]))
  const paths = new Map<string, WirePath>()
  const arrows: Point[] = []
  const pairs = new Set(links.map((l) => l.caller + '/' + target(l)))
  for (const link of links) {
    const a = points.get(link.caller),
      b = points.get(target(link))
    if (!a || !b) continue
    const paired = pairs.has(target(link) + '/' + link.caller)
    const other = [...points.values()].filter((p) => p !== a && p !== b)
    paths.set(linkId(link), a === b ? loop(a) : route(a, b, paired, other, arrows))
  }
  return paths
}
