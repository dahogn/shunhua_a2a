import { useT } from '@/i18n'
import { useState } from 'react'
import { Bot, MessagesSquare } from 'lucide-react'
import {
  MessageNotice,
  promptBox,
  PromptInputTextarea,
  PromptSubmit,
} from '@/components/ai-elements/prompt-input'
import { Session } from '../agent-details'
import { AgentPicker } from './agent-picker'

type Props = {
  space: string
  viewer: string
  current?: { target: string; id: string }
  created: (target: string, id: string) => void
  reset: () => void
}

export function CanvasChat({ space, viewer, current, created, reset }: Props) {
  const t = useT()
  const [draft, setDraft] = useState<{ target?: string; text: string }>({ text: '' })
  const target = current?.target ?? draft.target
  function picker(name: string, text: string, disabled: boolean) {
    if (current)
      return (
        <span
          title={name}
          className="inline-flex h-8 max-w-full items-center gap-1.5 px-2 text-xs font-medium"
        >
          <Bot className="size-4 shrink-0" />
          <span className="truncate">{name}</span>
        </span>
      )
    return (
      <AgentPicker
        space={space}
        viewer={viewer}
        target={target}
        name={name}
        disabled={disabled}
        select={(id) => setDraft({ target: id, text })}
      />
    )
  }
  if (target)
    return (
      <Session
        key={target}
        path={'spaces/' + space + '/agents/' + target}
        embedded={{
          conversationId: current?.id,
          initialText: current ? undefined : draft.text,
          picker,
          onSaved(id) {
            if (id) created(target, id)
          },
          onNew: reset,
        }}
      />
    )
  return (
    <div className="@container/chat flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-hidden text-center text-muted-foreground">
        <MessagesSquare className="mb-1 size-7 stroke-[1.5]" />
        <h3 className="font-medium text-foreground">{t('开始新对话')}</h3>
        <p className="text-sm">{t('选择智能体，发送消息后查看调用拓扑')}</p>
      </div>
      <div className="space-y-1 px-2 pb-2 @md/chat:px-4 @md/chat:pb-3">
        <div className={promptBox}>
          <PromptInputTextarea
            aria-label={t('消息')}
            rows={2}
            placeholder={t('输入消息…')}
            value={draft.text}
            onChange={(event) => setDraft({ text: event.target.value })}
          />
          <div className="flex items-end justify-between gap-1">
            {picker('', draft.text, false)}
            <PromptSubmit disabled compact />
          </div>
        </div>
        <MessageNotice />
      </div>
    </div>
  )
}
