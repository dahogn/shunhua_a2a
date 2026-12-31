import { expect, it } from 'vitest'
import type { TaggedCall } from './model'
import {
  frames,
  locateFrame,
  play,
  playTime,
  seekEvent,
  seekTime,
  through,
  windowCalls,
} from './playback'

const at = (ms: number) => new Date(ms).toISOString()
const report: TaggedCall = {
  id: 'a',
  caller: 'agent:report',
  targetId: 'review',
  callerName: '报告',
  targetName: '评审',
  method: 'SendStreamingMessage',
  startedAt: at(120),
  status: 'ERROR',
  sequence: 4,
  responseAt: at(135),
  frameTimes: [126, 126, 135],
  clientOnly: false,
  conversationId: 'abc',
  taskId: null,
  taskState: null,
  contextId: null,
  tags: [],
}
const data: TaggedCall = {
  ...report,
  id: 'b',
  targetId: 'data',
  targetName: '统计',
  status: 'OK',
  sequence: 2,
  responseAt: at(10000),
  frameTimes: null,
}

it('同毫秒的请求和流式分片逐个可达，拖动按包含该时刻的最后一个事件落点', () => {
  const events = frames([data, report], { from: 120 })
  expect(events.map((e) => [e.time, e.call.id, e.sequence])).toEqual([
    [120, 'a', 1],
    [120, 'b', 1],
    [126, 'a', 2],
    [126, 'a', 3],
    [135, 'a', 4],
    [10000, 'b', 2],
  ])
  expect(seekEvent(events, 0)).toEqual({ at: 120, index: 0 })
  expect(seekTime(events, 120)).toEqual({ at: 120, index: 1 })
  expect(seekTime(events, 127)).toEqual({ at: 127, index: 3 })
  expect(seekTime(events, 119).index).toBe(-1)
  expect(through(events, 0).size).toBe(1)
  expect(through(events, 1).size).toBe(2)
  expect(through(events, 2).get('a')).toMatchObject({
    sequence: 2,
    responseAt: at(126),
    status: 'RUNNING',
  })
  expect(through(events, 4).get('a')).toEqual(report)
  expect(through(events, 4).get('b')?.status).toBe('RUNNING')
  expect(through(events, 5).get('b')).toEqual(data)
})

it('按调用与帧序号精确定位并区分传输中断，等待完整结果时不误停在进行中的帧', () => {
  const events = frames([report, data], { from: 120 })
  expect(locateFrame(events, { id: report.id, replay: 2 })).toBe(2)
  expect(locateFrame(events, { id: report.id, replay: 3 })).toBe(3)
  const end = { id: report.id, replay: 'last' as const, complete: true }
  expect(locateFrame(events, end)).toBe(4)
  expect(locateFrame(events.slice(0, 4), end)).toBe(-1)
  const partial = frames([{ ...report, status: 'RUNNING' }], { from: 120 })
  expect(locateFrame(partial, end)).toBe(-1)
  expect(locateFrame(partial, { ...end, complete: false })).toBe(3)
  const dropped = frames([{ ...report, status: 'DISCONNECTED' }], { from: 120 })
  expect(locateFrame(dropped, { id: report.id, replay: 4 })).toBe(3)
  expect(locateFrame(dropped, end)).toBe(4)
})

it('范围包含起点并排除终点，回放排除选区开始前发起的调用', () => {
  expect(frames([report], { from: 120, to: 135 }).map((e) => e.kind)).toEqual([
    '请求',
    '响应',
    '响应',
  ])
  const range = { from: 135, to: 150 }
  expect(windowCalls([report], range).size).toBe(0)
  expect(frames([report], range)).toEqual([])
})

it('倍速按真实时间推进，跳过空闲仅缩短等待且保留所有事件', () => {
  const events = frames([data], { from: 0 })
  const first = seekEvent(events, 0)
  expect(playTime(play(events, first, 2, false, 20), 120)).toBe(320)
  expect(play(events, first, 1, false, 20).segment?.duration).toBe(9880)
  expect(play(events, first, 1, true, 20).segment?.duration).toBe(1000)
  expect(play(events, seekEvent(events, 1), 1, true, 20).segment).toBeUndefined()
})

it('保留连接中断前的最后一个响应帧，中断单独定位', () => {
  const call = { ...report, status: 'DISCONNECTED' as const, sequence: 2, frameTimes: [121] }
  const events = frames([call], { from: 0 })
  expect(events.map((e) => e.kind)).toEqual(['请求', '响应', '异常'])
  expect(through(events, 1).get('a')?.status).toBe('RUNNING')
})

it('逐帧查看时隐藏晚于当前事件的任务状态与操作异常', () => {
  const call = { ...report, issue: data, update: data }
  const events = frames([call, data], { from: 0 })
  const initial = through(events, 4).get(call.id)!
  expect(initial.issue).toBeUndefined()
  expect(initial.update).toBeUndefined()
  expect(through(events, 5).get(call.id)).toEqual(call)
})
