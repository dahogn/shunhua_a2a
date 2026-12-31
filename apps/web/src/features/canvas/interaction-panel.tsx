import { useT } from '@/i18n'
import type { ReactNode } from 'react'
import { History, PanelRightClose, SquarePen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CanvasChat } from './chat'
import { Sessions } from './sessions'

export type Mode = '对话' | '通信记录' | '历史会话'
export type Chat = {
  target: string
  id: string
  history?: { startedAt: string; finishedAt: string | null }
}

type Props = {
  space: string
  viewer: string
  mode: Mode
  change: (mode: Mode) => void
  current?: Chat
  generation: number
  open: (chat?: Chat) => void
  created: (chat: Chat) => void
  collapse: () => void
  children: ReactNode
}

export function InteractionPanel({
  space,
  viewer,
  mode,
  change,
  current,
  generation,
  open,
  created,
  collapse,
  children,
}: Props) {
  const t = useT()
  const history = mode === '历史会话'
  return (
    <Tabs
      value={mode}
      onValueChange={(value) => change(value as Mode)}
      className="h-full min-w-0 gap-0"
    >
      <header className="flex h-12 shrink-0 items-center gap-0.5 border-b px-2">
        <TabsList aria-label={t('交互面板')} className="me-auto">
          <TabsTrigger value="对话">{t('对话')}</TabsTrigger>
          <TabsTrigger value="通信记录">{t('通信记录')}</TabsTrigger>
        </TabsList>
        <Button
          variant={history ? 'secondary' : 'ghost'}
          size="icon"
          aria-label={t('历史会话')}
          title={t('历史会话')}
          aria-expanded={history}
          onClick={() => change(history ? '对话' : '历史会话')}
        >
          <History />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title={t('新建会话')}
          aria-label={t('新建会话')}
          onClick={() => open()}
        >
          <SquarePen />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title={t('收起面板')}
          aria-label={t('收起面板')}
          onClick={collapse}
        >
          <PanelRightClose />
        </Button>
      </header>
      {history && (
        <Sessions
          space={space}
          viewer={viewer}
          current={current?.id}
          select={(item) =>
            open({
              target: item.targetId,
              id: item.id,
              history: {
                startedAt: item.createdAt,
                finishedAt: item.execution === 'idle' ? item.updatedAt : null,
              },
            })
          }
          removed={(id) => {
            if (current?.id === id) open()
          }}
        />
      )}
      <TabsContent
        value="对话"
        forceMount
        className="flex min-h-0 flex-col data-[state=inactive]:hidden"
      >
        <CanvasChat
          key={generation}
          space={space}
          viewer={viewer}
          current={current}
          created={(target, id) => created({ target, id })}
          reset={() => open()}
        />
      </TabsContent>
      <TabsContent value="通信记录" className="min-h-0">
        {children}
      </TabsContent>
    </Tabs>
  )
}
