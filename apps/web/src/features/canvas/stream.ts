import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { CanvasUpdate } from '@shunhua/contracts'
import { client, getWorkspace, refreshAccess } from '../../lib/api'
import {
  aliases,
  failed,
  linkId,
  visibleCalls,
  type TaggedCall,
  type Range,
  type View,
} from './model'

export type Pulse = {
  id: string
  reverse: boolean
  failed: boolean
  time: number
  delay?: number
}
type Data = {
  entries: Map<string, TaggedCall>
  pulses: Map<string, Pulse[]>
  now: number
}
const empty: Data = { entries: new Map(), pulses: new Map(), now: 0 }

// 新订阅和服务端重置都从第一页开始。收齐后再交接，避免回放定位到半幅图。
export function collectSnapshot() {
  let first: CanvasUpdate | undefined
  return (page: CanvasUpdate) => {
    if (page.snapshot) first = page.more ? page : undefined
    else if (first) first.calls.push(...page.calls)
    if (page.more) return
    if (!first) return page
    const complete = { ...first, more: false, now: page.now }
    first = undefined
    return complete
  }
}

export function merge(
  old: Data | undefined,
  update: Omit<CanvasUpdate, 'calls'> & { calls: TaggedCall[] },
  time: number,
  animate: boolean,
): Data {
  const base = update.snapshot ? empty : (old ?? empty)
  const entries = new Map(base.entries)
  const pulses = new Map<string, Pulse[]>()
  for (const [id, list] of base.pulses) {
    const recent = list.filter((p) => time - p.time < 1600)
    if (recent.length) pulses.set(id, recent)
  }
  for (const row of update.calls) {
    const prior = entries.get(row.id)
    // 帧时间从第 2 帧开始。增量只携带末尾新增的部分，终态更新可能没有新帧。
    const times = prior?.frameTimes
    entries.set(
      row.id,
      times && row.frameTimes
        ? { ...row, frameTimes: row.frameTimes.length ? times.concat(row.frameTimes) : times }
        : row,
    )
    if (update.snapshot || !animate) continue
    const key = linkId(row)
    const list = pulses.get(key) ?? []
    if (!prior) list.push({ id: row.id, reverse: false, failed: false, time })
    const interrupted = row.status === 'DISCONNECTED' && prior?.status !== 'DISCONNECTED'
    if (interrupted || row.sequence > (prior?.sequence ?? 1))
      list.push({
        id: row.id + '/' + (interrupted ? 'end' : row.sequence),
        reverse: true,
        failed: failed(row),
        delay: prior ? 0 : 360,
        time,
      })
    pulses.set(key, list)
  }
  return { entries, pulses, now: update.now }
}

export function project(source: Data, view: View, conversation?: string) {
  const scoped =
    conversation === undefined
      ? source.entries
      : new Map([...source.entries].filter(([, row]) => row.conversationId === conversation))
  const calls = visibleCalls(scoped, view)
  return { calls, distribution: [...calls.values()], hidden: scoped.size - calls.size }
}

export function visiblePulses(pulses: Data['pulses'], entries: Data['entries']) {
  const visible = new Map<string, Pulse[]>()
  for (const [key, list] of pulses) {
    // 同一对服务可以同时处理多份委托。先按会话和视图过滤，再限制同时播放的动画。
    const items = list.filter((p) => entries.has(p.id.split('/')[0])).slice(-4)
    if (items.length) visible.set(key, items)
  }
  return visible
}

export function useStream(
  space: string,
  viewer: string,
  { from, to }: Range,
  view: View,
  conversation: string | undefined,
  accessChanged: () => void,
) {
  const query = new URLSearchParams({ from: new Date(from).toISOString() })
  if (to !== undefined) query.set('to', new Date(to).toISOString())
  const path = '/api/spaces/' + space + '/canvas?' + query
  const [data, setData] = useState<{
    path: string
    value: Data
    space: string
    viewer: string
    range: Range
  }>()
  const [status, setStatus] = useState<'' | '订阅已关闭' | '正在重连'>('')
  const revision = useRef<number | undefined>(undefined)
  const tag = useRef<ReturnType<typeof aliases> | undefined>(undefined)
  const reset = useEffectEvent(accessChanged)
  useEffect(() => {
    let source: EventSource
    let retry: number
    let closed = false
    function resetAccess() {
      revision.current = undefined
      tag.current = undefined
      reset()
      refreshAccess(viewer, space)
    }
    function disconnect() {
      clearTimeout(retry)
      source?.close()
      setStatus('正在重连')
    }
    async function revoked(event: Event) {
      if (closed || event.target !== source) return
      source.close()
      setData(undefined)
      setStatus('订阅已关闭')
      // 改密会换发 Cookie。仅在新会话仍属于原用户且保有空间权限时恢复订阅。
      const workspace = await client
        .fetchQuery({ queryKey: ['me'], queryFn: getWorkspace })
        .catch(() => null)
      if (closed || event.target !== source) return
      if (
        workspace?.user.id === viewer &&
        workspace.memberships.some((m) => m.space.id === space)
      ) {
        resetAccess()
        connect()
      } else closed = true
    }
    function connect() {
      if (closed) return
      clearTimeout(retry)
      source?.close()
      source = new EventSource(path)
      const collect = collectSnapshot()
      source.addEventListener('revoked', revoked)
      source.onmessage = (e) => {
        if (closed || e.target !== source) return
        const page: CanvasUpdate = JSON.parse(e.data)
        // 断线期间可能漏掉撤权通知，重连快照也要核对权限版本。
        if (page.snapshot) {
          if (revision.current !== undefined && revision.current !== page.accessRevision) {
            setData(undefined)
            resetAccess()
          }
          revision.current = page.accessRevision
        }
        const update = collect(page)
        if (!update) return
        if (
          update.snapshot ||
          update.calls.some(
            (c) =>
              c.conversationId &&
              !c.parentInvocationId &&
              (c.sequence === 1 || c.status !== 'RUNNING'),
          )
        )
          void client.invalidateQueries({ queryKey: ['conversations', viewer, space] })
        const tagged = { ...update, calls: update.calls.map((tag.current ??= aliases(space))) }
        const time = Date.now()
        setData((old) => ({
          path,
          space,
          viewer,
          range: { from, to },
          value: merge(old?.path === path ? old.value : undefined, tagged, time, to === undefined),
        }))
        setStatus('')
        if (update.snapshot)
          void client.invalidateQueries({ queryKey: ['invocation', viewer, space] })
        else {
          const changed = new Set(update.calls.map((call) => call.id))
          for (const call of update.calls)
            if (call.parentInvocationId && (call.sequence === 1 || call.status !== 'RUNNING'))
              changed.add(call.parentInvocationId)
          for (const id of changed)
            void client.invalidateQueries(
              { queryKey: ['invocation', viewer, space, id] },
              { cancelRefetch: false },
            )
        }
      }
      source.onerror = () => {
        if (closed) return
        setStatus('正在重连')
        if (source.readyState === EventSource.CLOSED) {
          void client.invalidateQueries({ queryKey: ['me'] })
          retry = window.setTimeout(connect, 3000)
        }
      }
    }
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', connect)
    if (navigator.onLine) connect()
    else disconnect()
    return () => {
      closed = true
      window.removeEventListener('online', connect)
      window.removeEventListener('offline', disconnect)
      source?.close()
      clearTimeout(retry)
    }
  }, [path, viewer, space, from, to])
  const loaded = data?.path === path
  // 时间查询交接时保留同一成员、同一空间的上一幅图，收到新快照再一次替换。
  const pending =
    !loaded && !status && data?.space === space && data.viewer === viewer ? data.range : undefined
  const source = data && (loaded || pending) ? data.value : empty
  useEffect(() => {
    if (!source.pulses.size) return
    const id = setTimeout(
      () =>
        setData((current) =>
          current?.value === source
            ? { ...current, value: { ...source, pulses: new Map() } }
            : current,
        ),
      1600,
    )
    return () => clearTimeout(id)
  }, [source])
  const { distribution, hidden } = useMemo(
    () => project(source, view, conversation),
    [source.entries, view, conversation],
  )
  return {
    distribution,
    pulses: source.pulses,
    now: source.now,
    pending,
    loaded,
    status,
    hidden,
  }
}
