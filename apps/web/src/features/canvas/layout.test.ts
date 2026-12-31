import { expect, it } from 'vitest'
import { extend, snap, type Positions } from './layout'
import { wireRoutes } from './routes'
import { linkId, type Link } from './model'

const edge = (a: number, b: number, total = 1): Link => ({
  caller: 'agent:' + a,
  targetId: String(b),
  name: '',
  total,
  failed: 0,
  running: false,
})
const ids = Array.from({ length: 8 }, (_, i) => 'agent:' + i)
const links = [
  edge(0, 1),
  edge(1, 2),
  edge(2, 3),
  edge(3, 2),
  edge(2, 4),
  edge(3, 4),
  edge(1, 4),
  edge(1, 5),
  edge(6, 2),
  edge(5, 7),
  edge(1, 3, 8),
]
const distance = (p: { x: number; y: number }, q: { x: number; y: number }) =>
  Math.hypot(p.x - q.x, p.y - q.y)
function clear(positions: Positions) {
  for (const [id, p] of positions)
    for (const [peer, q] of positions) if (id !== peer) expect(distance(p, q)).toBeGreaterThan(155)
}

it('八个节点紧凑排列，高频关系优先相邻，已有节点及手动位置固定', () => {
  const initial = extend(new Map(), ids, links)
  clear(initial)
  const xs = [...initial.values()].map((p) => p.x)
  expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(580)
  expect(distance(initial.get(ids[1])!, initial.get(ids[3])!)).toBeLessThan(164)
  expect(
    extend(
      initial,
      ids,
      links.map((l) => ({ ...l, total: 33 })),
    ),
  ).toBe(initial)
  const fixed = new Map(initial)
  fixed.set(ids[0], snap(fixed, ids[0], { x: -580, y: 80 }))
  const next = extend(fixed, [...ids, 'agent:8'], [...links, edge(0, 8)])
  for (const id of ids) expect(next.get(id)).toBe(fixed.get(id))
  expect(distance(fixed.get(ids[0])!, next.get('agent:8')!)).toBeLessThan(164)
  clear(next)
})

it('拖放落在已有节点上时选最近空位', () => {
  const positions = extend(new Map(), ids, links)
  const taken = positions.get(ids[1])!
  const end = snap(positions, ids[0], taken)
  expect(end).not.toEqual(taken)
  expect(snap(positions, ids[0], end)).toEqual(end)
  clear(new Map(positions).set(ids[0], end))
})

it('跨格连线绕过中间头像，反向走另一侧，自调用保留回环', () => {
  const positions = new Map(ids.slice(0, 3).map((id, i) => [id, { x: i * 163, y: 0 }]))
  const links = [edge(0, 2), edge(2, 0), edge(1, 1)]
  const routes = wireRoutes(positions, links)
  expect(routes.size).toBe(3)
  const controls = links
    .slice(0, 2)
    .map((l) => Number(routes.get(linkId(l))!.path.split(' Q ')[1].split(' ')[1]))
  expect(Math.min(...controls)).toBeLessThan(-40)
  expect(Math.max(...controls)).toBeGreaterThan(130)
  expect(routes.get(linkId(links[2]))!.path).toContain(' c ')
})
