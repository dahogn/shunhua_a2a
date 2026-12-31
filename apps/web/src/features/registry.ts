import { useQuery } from '@tanstack/react-query'
import type { AgentSummary, ManagedAgent } from '@shunhua/contracts'
import { api, pollSnapshot } from '@/lib/api'

export function catalogOptions(viewer: string, spaceId: string, q = '') {
  const path = 'spaces/' + spaceId + '/agents' + (q ? '?q=' + encodeURIComponent(q) : '')
  return {
    queryKey: ['catalog', viewer, spaceId, q],
    queryFn: pollSnapshot(({ signal }) => api<AgentSummary[]>(path, 'GET', undefined, { signal })),
    staleTime: 15000,
    gcTime: 0,
  }
}

export function useRegistry(viewer: string, spaceId: string, admin: boolean) {
  return useQuery({
    queryKey: ['registry', viewer, spaceId, admin],
    queryFn: pollSnapshot(() => api<ManagedAgent[]>('spaces/' + spaceId + '/registry')),
    refetchInterval: 15000,
    gcTime: 0,
  })
}
