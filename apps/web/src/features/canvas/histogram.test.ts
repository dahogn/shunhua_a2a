import { expect, test } from 'vitest'
import type { AgentChange, CanvasCall } from '@shunhua/contracts'
import {
  activity,
  autoSeconds,
  barWidth,
  changeMarkers,
  histogram,
  statistics,
  timeTicks,
} from './histogram'
import { editWindow, pan, zoom } from './time'

const base = new Date(2026, 11, 24, 10, 0).getTime()
const minute = 60000
const time = (offset: number) => new Date(base + offset).toISOString()
function call(
  start: number,
  response?: number,
  status = response === undefined ? 'RUNNING' : 'OK',
) {
  return {
    startedAt: time(start),
    responseAt: response === undefined ? null : time(response),
    method: 'SendStreamingMessage',
    sequence: 100,
    caller: 'user:me',
    targetId: 'a',
    status,
  } as CanvasCall
}

test('变更按检测时刻落入半开视口，密集标记可展开，会话只显示关联目标', () => {
  const change = (offset: number, targetId = 'a') =>
    ({ detectedAt: time(offset), targetId }) as AgentChange
  const first = change(0)
  const next = change(15)
  const other = change(500, 'b')
  const changes = [change(1000), other, next, first, change(-1)]
  const view = { from: base, to: base + 1000 }
  expect(changeMarkers(changes, view, 500)).toEqual([
    { x: 0, items: [first, next] },
    { x: 250, items: [other] },
  ])
  expect(changeMarkers(changes, view, 2000, [call(100)])).toEqual([
    { x: 0, items: [first] },
    { x: 30, items: [next] },
  ])
  expect(changeMarkers(changes, view, 500, [])).toEqual([])
})

test('自然分钟对齐，观察区间和柱子包含左端点且排除右端点', () => {
  const from = base + 1234
  const to = base + 10 * minute
  expect(
    histogram(
      [
        call(1233),
        call(1234, 5 * minute),
        call(5 * minute, 10 * minute, 'ERROR'),
        call(10 * minute),
      ],
      from,
      to,
      300,
    ),
  ).toEqual([
    { from, to: base + 5 * minute, total: 1, errors: 0 },
    { from: base + 5 * minute, to, total: 1, errors: 1 },
  ])
})

test('跨时段回复只计一次，异常归入请求所在柱，正在接收的流不重复统计分片', () => {
  const calls = [call(-1, 0), call(0, minute, 'ERROR'), call(minute + 1)]
  const bins = histogram(calls, base, base + 2 * minute, 60)
  expect(bins).toMatchObject([
    { total: 1, errors: 1 },
    { total: 1, errors: 0 },
  ])
})

test('选区按精确时间计数，参与智能体去重，排除用户和外部 Client', () => {
  const calls = [
    call(-1),
    call(0),
    { ...call(1, 2, 'ERROR'), caller: 'agent:b' },
    { ...call(2), caller: 'agent:a', targetId: 'b' },
    { ...call(3), caller: 'agent:client', clientOnly: true },
    call(4),
  ]
  expect(statistics(calls, { from: base, to: base + 4 })).toEqual({
    total: 4,
    errors: 1,
    agents: 2,
  })
})

test('按秒统计请求和回复，空闲秒保留空白', () => {
  const bins = histogram([call(50, 999), call(1000, 3010)], base, base + 4000, 1)
  expect(bins.map((b) => [b.from - base, b.total])).toEqual([
    [0, 1],
    [1000, 1],
  ])
})

test('根据范围和可用宽度自动调整间隔，单柱限宽，相邻柱留白', () => {
  expect(autoSeconds(minute, 720)).toBe(1)
  expect(autoSeconds(1000, 720)).toBe(0.02)
  expect(autoSeconds(minute, 360)).toBe(2)
  expect(autoSeconds(60 * minute, 720)).toBe(60)
  expect(barWidth(720)).toBe(18)
  expect(barWidth(7)).toBeLessThan(7)
})

test('时间刻度随自然间隔平移', () => {
  expect(timeTicks(base, base + 15000, 5, 300)).toEqual([
    { start: base + 5000, x: 100 },
    { start: base + 10000, x: 200 },
  ])
  expect(timeTicks(base, base + minute, 1, 360).every((t) => (t.start - base) % 1000 === 0)).toBe(
    true,
  )
})

test('同一根柱内的活动按空闲间隔分段，嵌套调用与跨柱响应保留在同一段', () => {
  const calls = [call(0, 9000), call(500, 600), call(12000, 13000), call(16001, 16100)]
  const view = { from: base, to: base + minute }
  expect(activity(calls, view, base + 12000)).toEqual({ from: base, to: base + 13001 })
  expect(activity(calls, view, base + 20000)).toEqual({
    from: base + 16001,
    to: base + 16101,
  })
  expect(activity(calls, { from: base + 5, to: base + 8 }, base + 7)).toBeUndefined()
  expect(activity(calls, { from: base + 450, to: base + 550 }, base + 500)).toEqual({
    from: base,
    to: base + 13001,
  })
})

test('指针锚定缩放，平移触及现在保持跨度，移动和单边编辑不改变视口', () => {
  const view = { from: 100, to: 500 }
  const selection = { from: 200, to: 300 }
  expect(zoom(view, 0.25, 0.5, 500)).toEqual({ from: 150, to: 350 })
  expect(pan(view, 500, 600)).toEqual({ from: 200, to: 600 })
  expect(editWindow(view, selection, 'move', -200)).toEqual({ from: 100, to: 200 })
  expect(editWindow(view, selection, 'to', -200)).toEqual({ from: 200, to: 201 })
  expect(editWindow(view, selection, 'from', -200)).toEqual({ from: 100, to: 300 })
  expect(view).toEqual({ from: 100, to: 500 })
})
