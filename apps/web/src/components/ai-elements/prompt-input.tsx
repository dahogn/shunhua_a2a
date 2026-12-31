import { useT } from '@/i18n'
// Adapted from Vercel AI Elements, Copyright 2023 Vercel, Inc. (Apache-2.0).
// https://github.com/vercel/ai-elements/blob/main/packages/elements/src/prompt-input.tsx
// Uses a controlled native textarea, local buttons and A2A file handlers.
import { useContext, useState, type ComponentProps, type KeyboardEventHandler } from 'react'
import { Retention, retentionLabel } from '@/lib/retention'
import { Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export const promptBox =
  'flex max-h-[max(10rem,49cqh)] shrink-0 flex-col gap-1 rounded-xl border border-input bg-card p-2 shadow-xs focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20'

export function PromptSubmit({
  disabled,
  reading,
  compact,
  action,
}: {
  disabled: boolean
  reading?: boolean
  compact?: boolean
  action?: string
}) {
  const t = useT()
  const label = reading ? t('读取中…') : (action ?? t('发送'))
  return (
    <Button type="submit" size="sm" disabled={disabled} aria-label={label}>
      <Send />
      <span className={compact ? 'hidden @lg/chat:inline' : undefined}>{label}</span>
    </Button>
  )
}

export function MessageNotice({ canReadBody = true }: { canReadBody?: boolean }) {
  const t = useT()
  const seconds = useContext(Retention)
  return (
    <p className="px-1 text-center text-xs text-muted-foreground">
      {t('个人身份 · ')}
      {retentionLabel(seconds)} ·{' '}
      {seconds === 0
        ? t('关闭后无法回看正文和附件')
        : (canReadBody ? '' : t('你无权回看正文。')) + t('获授权成员可查看正文和附件')}
    </p>
  )
}

export function PromptInputTextarea({
  onKeyDown,
  className,
  addFiles,
  ...props
}: ComponentProps<'textarea'> & { addFiles?: (files: File[]) => void }) {
  const [isComposing, setIsComposing] = useState(false)
  const handleKeyDown: KeyboardEventHandler<HTMLTextAreaElement> = (e) => {
    onKeyDown?.(e)
    if (
      e.defaultPrevented ||
      e.key !== 'Enter' ||
      e.shiftKey ||
      isComposing ||
      e.nativeEvent.isComposing ||
      e.nativeEvent.keyCode === 229
    )
      return
    e.preventDefault()
    const { form } = e.currentTarget
    if (!form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled)
      form?.requestSubmit()
  }

  return (
    <textarea
      className={cn(
        'field-sizing-content block max-h-[18dvh] min-h-14 w-full resize-none bg-transparent px-2 py-1 text-base placeholder:text-muted-foreground focus-visible:outline-hidden sm:text-sm',
        className,
      )}
      name="message"
      onCompositionEnd={() => setIsComposing(false)}
      onCompositionStart={() => setIsComposing(true)}
      onKeyDown={handleKeyDown}
      onPaste={(event) => {
        if (!addFiles || !event.clipboardData.files.length) return
        event.preventDefault()
        addFiles(Array.from(event.clipboardData.files))
      }}
      {...props}
    />
  )
}

export function PromptInputTools({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex min-w-0 flex-wrap items-center gap-1', className)} {...props} />
}

export function PromptInputButton(props: ComponentProps<typeof Button>) {
  return <Button type="button" variant="ghost" size="sm" {...props} />
}
