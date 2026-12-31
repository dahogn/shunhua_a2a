import { useQuery } from '@tanstack/react-query'
import type { ManagedAgent } from '@shunhua/contracts'
import { api, pollSnapshot } from '@/lib/api'

export function useRegistry(viewer: string, spaceId: string, admin: boolean) {
  return useQuery({
    queryKey: ['registry', viewer, spaceId, admin],
    queryFn: pollSnapshot(() => api<ManagedAgent[]>('spaces/' + spaceId + '/registry')),
    refetchInterval: 15000,
    gcTime: 0,
  })
}
