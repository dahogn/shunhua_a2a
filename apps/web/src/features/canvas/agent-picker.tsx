import { useT } from '@/i18n'
import { useState } from 'react'
import { Lines } from '@/components/loading'
import * as Popover from '@radix-ui/react-popover'
import { Command } from 'cmdk'
import { useQuery } from '@tanstack/react-query'
import { Bot, Check, ChevronDown, Search } from 'lucide-react'
import type { AgentSummary } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { HealthLabel } from '../service-status'

type Props = {
  space: string
  viewer: string
  target?: string
  name?: string
  disabled?: boolean
  select: (id: string) => void
}

export function AgentPicker({ space, viewer, target, name, disabled, select }: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const agents = useQuery({
    queryKey: ['catalog', viewer, space, ''],
    queryFn: () => api<AgentSummary[]>('spaces/' + space + '/agents'),
    enabled: open,
    refetchInterval: open ? 15000 : false,
    gcTime: 0,
  })
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-w-0 max-w-full rounded-full bg-muted text-xs"
          aria-label={t('选择智能体')}
          title={name || t('选择智能体')}
          disabled={disabled}
        >
          <Bot />
          <span className="truncate">{name || t('选择智能体')}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-label={t('选择智能体')}
          className="z-50 w-80 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border bg-popover text-sm text-popover-foreground shadow-lg"
        >
          <Command label={t('搜索智能体')}>
            <div className="flex items-center gap-2 border-b px-3">
              <Search className="size-4 text-muted-foreground" />
              <Command.Input
                placeholder={t('搜索智能体')}
                className="h-10 min-w-0 flex-1 bg-transparent outline-none"
              />
            </div>
            <Command.List className="max-h-[min(18rem,calc(var(--radix-popover-content-available-height)-3rem))] overflow-y-auto overscroll-contain p-1.5">
              {agents.isError ? (
                <Button variant="ghost" className="w-full" onClick={() => void agents.refetch()}>
                  {t('重试加载智能体')}
                </Button>
              ) : agents.isPending ? (
                <Lines label={t('正在加载智能体…')} className="space-y-6 p-3" />
              ) : (
                <>
                  <Command.Empty className="p-4 text-center text-muted-foreground">
                    {agents.data.length ? t('未找到匹配的智能体') : t('暂无可调用的智能体')}
                  </Command.Empty>
                  {agents.data.map((agent) => (
                    <Command.Item
                      key={agent.id}
                      value={agent.id}
                      disabled={agent.canInvoke === false}
                      keywords={[agent.name, ...agent.skills, ...agent.tags]}
                      onSelect={() => {
                        setOpen(false)
                        if (target !== agent.id) select(agent.id)
                      }}
                      className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2.5 data-[selected=true]:bg-accent data-[disabled=true]:cursor-default data-[disabled=true]:text-muted-foreground"
                    >
                      <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                      {agent.id === target && <Check className="size-4" />}
                      {agent.canInvoke === false ? (
                        <span className="text-xs">{t('仅可发现')}</span>
                      ) : (
                        agent.health && <HealthLabel health={agent.health} />
                      )}
                    </Command.Item>
                  ))}
                </>
              )}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
