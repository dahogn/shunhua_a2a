import { useT } from '@/i18n'
import { useRef, useState, type RefObject } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { BookOpen, X } from 'lucide-react'
import type { AgentDetail } from '@shunhua/contracts'
import { Suggestion } from '@/components/ai-elements/conversation'
import { PromptInputButton } from '@/components/ai-elements/prompt-input'
import { AgentIcon, Skills } from '../card-info'
import { resolveCapabilities } from './inputs'

type Props = { card: AgentDetail['card']; choose: (skillId: string, text: string) => void }
type Groups = ReturnType<typeof resolveCapabilities>['groups']

function canFill(group: Groups[number]) {
  return group.text.length > 0 || group.templates.length > 0
}

export function Welcome({ card, forms, choose }: Props & Pick<AgentDetail, 'forms'>) {
  const t = useT()
  const { groups } = resolveCapabilities(card, forms)
  const suggestions = card.skills.flatMap((skill, index) => {
    if (!canFill(groups[index])) return []
    return (skill.examples ?? [])
      .filter((text) => text.trim())
      .map((text) => ({ skillId: skill.id, text }))
  })
  return (
    <div className="m-auto flex w-full max-w-lg flex-col items-center gap-2 text-center [overflow-wrap:anywhere]">
      <AgentIcon name={card.name} url={card.iconUrl} />
      <h3 className="text-xl font-semibold">{card.name}</h3>
      <p className="text-sm leading-6 text-muted-foreground">{card.description}</p>
      {suggestions.length > 0 && (
        <div className="mt-4 flex w-full flex-wrap justify-center gap-2">
          <p className="mb-1 w-full text-xs text-muted-foreground">{t('选择示例，编辑后发送')}</p>
          {suggestions.slice(0, 4).map(({ text, skillId }, i) => (
            <Suggestion
              key={i}
              suggestion={text}
              className="h-auto min-h-9 max-w-full rounded-xl px-4 py-2 text-start font-normal [&>span]:line-clamp-2 [&>span]:whitespace-normal"
              onClick={() => choose(skillId, text)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

type ExamplesProps = Props & {
  anchor: RefObject<HTMLFormElement | null>
  groups?: Groups
}

export function Examples({ card, choose, anchor, groups }: ExamplesProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const selected = useRef(false)

  function renderExample(skillId: string, text: string) {
    if (!text.trim() || !groups?.some((group) => group.skillId === skillId && canFill(group)))
      return text
    return (
      <button
        type="button"
        className="block min-h-7 w-full text-start whitespace-pre-wrap text-link underline-offset-4 hover:underline"
        onClick={() => {
          selected.current = true
          choose(skillId, text)
          setOpen(false)
        }}
      >
        {text}
      </button>
    )
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Anchor virtualRef={anchor} />
      <Popover.Trigger asChild>
        <PromptInputButton
          aria-label={t('能力与示例')}
          title={t('能力与示例')}
          className="text-muted-foreground data-[state=open]:bg-accent"
        >
          <BookOpen />
          <span className="hidden @lg/chat:inline">{t('能力与示例')}</span>
        </PromptInputButton>
      </Popover.Trigger>
      {/* 使用原生模态框所在的顶层，避免挂到 body 后被遮挡。 */}
      <Popover.Content
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        onCloseAutoFocus={(event) => {
          if (selected.current) event.preventDefault()
          selected.current = false
        }}
        className="z-50 flex max-h-[min(24rem,60cqh,var(--radix-popover-content-available-height))] w-96 max-w-[calc(100cqw-2rem)] flex-col rounded-xl border bg-popover text-sm text-popover-foreground shadow-lg"
      >
        <div className="flex items-center justify-between border-b px-4 py-2">
          <Popover.Title className="font-medium">{t('能力与示例')}</Popover.Title>
          <Popover.Close asChild>
            <PromptInputButton className="-me-2 size-8" aria-label={t('关闭示例')}>
              <X />
            </PromptInputButton>
          </Popover.Close>
        </div>
        <div className="space-y-4 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere]">
          <p className="text-xs text-muted-foreground">
            {t('默认输入 ')}
            {card.defaultInputModes.join(t('、')) || t('未声明')}
            {t(' · 输出')} {card.defaultOutputModes.join(t('、')) || t('未声明')}
          </p>
          <Skills card={card} renderExample={renderExample} />
        </div>
      </Popover.Content>
    </Popover.Root>
  )
}
