import { useEffect, useMemo, useState } from 'react'
import {
  frames,
  locateFrame,
  type FrameTarget,
  play,
  playTime,
  seekEvent,
  seekTime,
  through,
  windowCalls,
  type Cursor,
  type Moment,
  type Frame,
} from './playback'
import { linkId, type Item, type Range, type TaggedCall } from './model'
import type { Pulse } from './stream'

type Snapshot = { calls: TaggedCall[]; end: number }
const quiet = new Map<string, Pulse[]>()

// 快速连发时允许前一个光点走完，限制同一路径上的并行动画数量。
function packets(previous: typeof quiet, step: Frame) {
  const time = Date.now(),
    key = linkId(step.call)
  const id = step.call.id + '/' + step.sequence
  const next = new Map<string, Pulse[]>()
  for (const [edge, list] of previous) {
    const recent = list.filter((p) => p.id !== id && time - p.time < 760)
    if (recent.length) next.set(edge, recent)
  }
  next.set(key, [
    ...(next.get(key) ?? []).slice(-1),
    {
      id,
      time,
      reverse: step.kind !== '请求',
      failed: step.kind === '异常',
    },
  ])
  return next
}

export function usePlayer(
  source: TaggedCall[],
  range: Range,
  now: number,
  loaded: boolean,
  inspect: () => void,
) {
  const [snapshot, freeze] = useState<Snapshot>()
  const [cursor, setCursor] = useState<Cursor>()
  const [marker, mark] = useState<number>()
  const [speed, setSpeed] = useState(1)
  const [skip, setSkip] = useState(true)
  const [pulses, flash] = useState(quiet)
  const calls = loaded && snapshot ? snapshot.calls : source
  const entries = useMemo(() => windowCalls(calls, range), [calls, range])
  const events = useMemo(() => frames([...entries.values()], range), [entries, range])
  // 框选和回放共用全程的节点、避障路径，隐藏的身份在原位置预留空间。
  const participants = useMemo(() => new Map(calls.map((c) => [c.id, c])), [calls])
  const index = loaded ? cursor?.index : undefined
  const event = index !== undefined ? events[index] : undefined
  const past = useMemo(
    () => (index === undefined ? entries : through(events, index)),
    [events, entries, index],
  )
  const playing = !!cursor?.segment
  function reset() {
    setCursor(undefined)
    mark(undefined)
    freeze(undefined)
    flash(quiet)
  }
  // 编辑选区时展示整个选区的通信，保留播放头的绝对时刻，丢弃旧事件序号。
  function park() {
    if (!cursor) return
    reset()
    mark(playTime(cursor, performance.now()))
  }
  function go(moment: Moment, run = false, animate = false) {
    mark(undefined)
    if (!snapshot) freeze({ calls: source, end: Math.max(now + 1, Date.now(), range.from + 1) })
    const step = events[moment.index]
    setCursor(run ? play(events, moment, speed, skip, performance.now()) : moment)
    flash(step && animate ? packets(run && playing ? pulses : quiet, step) : quiet)
  }
  function pause() {
    if (cursor?.segment) setCursor({ index: cursor.index, at: playTime(cursor, performance.now()) })
    flash(quiet)
  }
  function step(delta: number) {
    if (!loaded || !events.length) return
    inspect()
    const position = cursor ?? (marker !== undefined ? seekTime(events, marker) : undefined)
    const i = position ? position.index + delta : delta > 0 ? 0 : events.length - 1
    go(seekEvent(events, Math.min(events.length - 1, Math.max(0, i))), false, true)
  }
  function toggle() {
    if (playing) return pause()
    if (!loaded || !events.length) return
    inspect()
    const position = cursor ?? (marker !== undefined ? seekTime(events, marker) : undefined)
    const restart = !position || position.index >= events.length - 1 || position.at < range.from
    go(restart ? seekEvent(events, 0) : position, true, true)
  }
  function seek(at: number) {
    if (!loaded) return
    inspect()
    go(seekTime(events, at))
  }
  function locate(item: Item | FrameTarget) {
    const i = locateFrame(events, item)
    if (i < 0) return false
    go(seekEvent(events, i), false, true)
    return true
  }
  function configure(rate: number, skipIdle: boolean) {
    if (cursor?.segment) {
      const now = performance.now()
      setCursor(
        play(events, { at: playTime(cursor, now), index: cursor.index }, rate, skipIdle, now),
      )
    }
    setSkip(skipIdle)
    setSpeed(rate)
  }
  useEffect(() => {
    if (!loaded) {
      if (cursor) reset()
      return
    }
    if (!cursor?.segment) return
    const next = cursor.index + 1
    if (!events[next]) return
    // 即便渲染耗时超过倍速间隔，也先让当前事件的节点、连线和消息绘制一帧。
    const { end } = cursor.segment
    let timer: number | undefined
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(
        () => {
          go(seekEvent(events, next), true, true)
        },
        Math.max(0, end - performance.now()),
      )
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [cursor, events, loaded])
  return {
    calls,
    entries,
    participants,
    past,
    cursor,
    marker,
    park,
    event,
    events,
    pulses,
    playing,
    speed,
    skip,
    snapshotEnd: snapshot?.end,
    step,
    toggle,
    seek,
    locate,
    configure,
    pause,
    reset,
  }
}
export type Player = ReturnType<typeof usePlayer>
