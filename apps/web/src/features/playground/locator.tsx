import { useT } from '@/i18n'
import { createContext, useContext } from 'react'
import { useMutation } from '@tanstack/react-query'
import { LocateFixed } from 'lucide-react'
import type { Invocation, InvocationDetail } from '@shunhua/contracts'
import { api } from '@/lib/api'

// 仅从本人在线体验取得会话编号，空间共享的调用详情没有这个字段。
type Conversation = {
  id: string
  history?: Pick<Invocation, 'startedAt' | 'finishedAt'>
}
type LocatedCall = Invocation & { personalConversation?: Conversation }
export type InvocationFocus = Pick<
  LocatedCall,
  'id' | 'spaceId' | 'targetId' | 'method' | 'startedAt' | 'finishedAt' | 'personalConversation'
> & { replay?: number | 'last' }
export const ConversationContext = createContext<Conversation | undefined>(undefined)
export const LocateContext = createContext<{
  path: string
  locate: (call: LocatedCall) => void
} | null>(null)

// 嵌入调用拓扑的对话由画布提供时间索引，协议请求仍由会话自身管理。
export const TurnTimeContext = createContext<{
  active?: string
  time: (key: string) => string | undefined
  seek: (key: string) => void
} | null>(null)

export function Locate({ id, rpc }: { id: string; rpc?: string }) {
  const target = useContext(LocateContext)
  if (!target) return null
  return <Lookup {...target} id={id} rpc={rpc} />
}

function Lookup({
  id,
  rpc,
  path,
  locate,
}: {
  id: string
  rpc?: string
  path: string
  locate: (call: LocatedCall) => void
}) {
  const t = useT()
  const personalConversation = useContext(ConversationContext)
  const lookup = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      const space = path.split('/agents/')[0]
      const { events, ...call } = await api<InvocationDetail>(
        space + '/invocations/' + encodeURIComponent(id) + '?limit=1',
      )
      if (
        call.id !== id ||
        path !== `spaces/${call.spaceId}/agents/${call.targetId}` ||
        ((call.bodyState ?? 'available') === 'available' && events[0]?.payload.id !== rpc)
      )
        throw new Error(t('找不到对应的调用记录'))
      return { ...call, personalConversation }
    },
  })
  return (
    <div className="text-xs">
      <button
        type="button"
        className="flex cursor-pointer items-center gap-1.5 py-1 text-link hover:underline disabled:opacity-60"
        disabled={lookup.isPending}
        onClick={() => lookup.mutate(undefined, { onSuccess: locate })}
      >
        <LocateFixed size={15} />
        {t(' 在调用拓扑中定位')}
      </button>
      {lookup.isError && (
        <p role="alert" className="text-destructive">
          {lookup.error.message}
        </p>
      )}
    </div>
  )
}
