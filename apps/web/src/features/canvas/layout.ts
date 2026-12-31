import { defineHex, Grid, pointToCube, ring, type Point } from 'honeycomb-grid'
import type { Rect } from '@xyflow/react'
import { target, type Link } from './model'

export const width = 124
export const height = 110
export const center = { x: width / 2, y: 43 }
const Cell = defineHex({ dimensions: 94 })
const origin = new Cell()
const spacing = origin.width
export const firstRing = { width: width + 3 * spacing, height: height + 1.5 * origin.height }
export type Positions = Map<string, Point>

const cellAt = (point: Point) => new Cell(pointToCube(Cell.settings, point))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
function perimeter(at: Point, radius: number) {
  return new Grid(Cell, ring({ center: cellAt(at), radius })).toArray()
}

function nearest(points: Point[], score: (point: Point) => number) {
  let best = Infinity
  let result = points[0]
  for (const p of points) {
    const cost = score(p)
    if (cost < best - 0.001) {
      best = cost
      result = p
    }
  }
  return { x: result.x, y: result.y }
}

// 坐标按 React Flow 左上角统一对齐。拖放只占用一个空格，保留其他身份的位置。
export function snap(positions: Positions, id: string, point: Point) {
  const taken = new Set(
    [...positions].filter(([key]) => key !== id).map(([, p]) => cellAt(p).toString()),
  )
  const cell = cellAt(point)
  for (let radius = 0; ; radius++) {
    const cells = radius ? perimeter(cell, radius) : [cell]
    const free = cells.filter((c) => !taken.has(c.toString()))
    if (free.length) return nearest(free, (p) => distance(p, point))
  }
}

function side(a: Point, b: Point, p: Point) {
  return Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
}

function crosses(a: Point, b: Point, c: Point, d: Point) {
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
}

// 首次从联系最多的身份向外生长，此后只给新增身份分配网格。双向调用共同决定邻近度。
export function extend(
  previous: Positions,
  ids: string[],
  links: Link[],
  bounds?: Rect,
): Positions {
  const waiting = ids.filter((id) => !previous.has(id))
  if (!waiting.length) return previous
  const positions = new Map(previous)
  const adjacent = new Map(ids.map((id) => [id, new Map<string, number>()]))
  for (const link of links) {
    const a = link.caller,
      b = target(link)
    if (a === b) continue
    const weight = (adjacent.get(a)?.get(b) ?? 0) + 1 + Math.log2(link.total)
    adjacent.get(a)?.set(b, weight)
    adjacent.get(b)?.set(a, weight)
  }
  const occupied = new Set<string>()
  const frontier = new Map([[origin.toString(), origin]])
  function occupy(p: Point) {
    const key = cellAt(p).toString()
    occupied.add(key)
    frontier.delete(key)
    for (const next of perimeter(p, 1))
      if (!occupied.has(next.toString())) frontier.set(next.toString(), next)
  }
  for (const p of previous.values()) occupy(p)
  const order = waiting.map((id) => {
    const peers = [...adjacent.get(id)!]
    const total = peers.reduce((sum, [, weight]) => sum + weight, 0)
    return { id, peers, total }
  })
  while (order.length) {
    let priority = -Infinity,
      index = 0
    for (const [i, item] of order.entries()) {
      const connected = item.peers.reduce((sum, [key, w]) => sum + (positions.has(key) ? w : 0), 0)
      const rank = connected * 100 + item.total + (item.id.startsWith('user:') ? -0.1 : 0)
      if (rank > priority) {
        index = i
        priority = rank
      }
    }
    const { id, peers } = order.splice(index, 1)[0]
    const placed = peers.filter(([peer]) => positions.has(peer))
    const segments =
      links.length > 120
        ? []
        : links.flatMap((link) => {
            const a = positions.get(link.caller),
              b = positions.get(target(link))
            return a && b && a !== b ? [{ a, b }] : []
          })
    const next = nearest([...frontier.values()], (p) => {
      let score = ((p.x ** 2 + 1.25 * p.y ** 2) / spacing ** 2) * 0.45
      if (
        bounds &&
        (p.x < bounds.x ||
          p.y < bounds.y ||
          p.x + width > bounds.x + bounds.width ||
          p.y + height > bounds.y + bounds.height)
      )
        score += 16
      for (const [peer, weight] of placed) {
        const q = positions.get(peer)!
        score += (distance(p, q) / spacing - 1) ** 2 * weight * 3
        for (const { a, b } of segments) if (a !== q && b !== q && crosses(p, q, a, b)) score += 2
      }
      if (id.startsWith('user:')) score += (0.1 * p.x) / spacing
      return score
    })
    positions.set(id, next)
    occupy(next)
  }
  return positions
}
