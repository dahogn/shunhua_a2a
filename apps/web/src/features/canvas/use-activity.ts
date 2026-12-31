import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ActivityCall, AgentChange } from '@shunhua/contracts'
import { api, request } from '@/lib/api'
import type { Range, TimeWindow, View } from './model'
import { covers } from './time'

export type Scope = { space: string; viewer: string; view: View; conversation?: string }

function expanded({ from, to }: TimeWindow, live: boolean) {
  const extra = Math.max(live ? 30000 : 3000, Math.round((to - from) / 4))
  return { from: Math.max(0, from - extra), to: to + extra }
}

// 缩放、平移只补齐视口所需的摘要，保留画布的 SSE 与正在播放的快照。
export function useActivity(
  { space, viewer, view, conversation }: Scope,
  viewport: TimeWindow,
  source: Range,
  calls: ActivityCall[],
  loaded: boolean,
  live: boolean,
) {
  const [query, setQuery] = useState(() => expanded(viewport, live))
  const remote = !covers(source, viewport)
  const covered = covers(query, viewport)
  const { from, to } = viewport
  useEffect(() => {
    if (!loaded || covered) return
    const id = setTimeout(() => setQuery(expanded({ from, to }, live)), live ? 0 : 140)
    return () => clearTimeout(id)
  }, [from, to, live, loaded, covered])
  const params = () =>
    new URLSearchParams({
      from: new Date(query.from).toISOString(),
      to: new Date(query.to).toISOString(),
    })
  // 没有调用时也可能检测到变更。沿用 activity 的撤权清理范围，单独刷新时间标记。
  const changes = useQuery({
    queryKey: ['activity', viewer, space, 'changes', query],
    enabled: loaded && covered,
    gcTime: 0,
    refetchInterval: live ? 15000 : false,
    queryFn: ({ signal }) =>
      api<AgentChange[]>('spaces/' + space + '/canvas/changes?' + params(), 'GET', undefined, {
        signal,
        viewer,
      }),
  })
  const result = useQuery({
    queryKey: ['activity', viewer, space, view, conversation, query],
    enabled: loaded && remote && covered,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const filter = params()
      if (view === '业务视图') filter.set('business', '1')
      if (conversation) filter.set('conversationId', conversation)
      const response = await request(
        'spaces/' + space + '/canvas/activity?' + filter,
        'GET',
        undefined,
        { signal, headers: {} },
      )
      return response.json() as Promise<ActivityCall[]>
    },
  })
  const combined = useMemo(() => {
    if (!loaded || !remote || !result.data) return calls
    return calls.concat(
      result.data.filter((call) => {
        const at = Date.parse(call.startedAt)
        return at < source.from || at >= (source.to ?? Infinity)
      }),
    )
  }, [loaded, remote, calls, source, result.data])
  const pending = !loaded || (remote && (!covered || !result.data))
  return {
    calls: combined,
    pending,
    error: remote && result.isError,
    changes: loaded && !changes.isError ? changes.data : undefined,
    changeError: loaded && changes.isError,
  }
}
