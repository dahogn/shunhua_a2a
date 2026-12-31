import { useT } from '@/i18n'
// Adapted from vercel/ai-elements conversation.tsx and suggestion.tsx.
// Copyright 2023 Vercel, Inc. (Apache-2.0, see LICENSE). Local layout and A2A examples.
import { ArrowDownIcon } from 'lucide-react'
import { useEffect, type ComponentProps } from 'react'
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function Conversation({ className, ...props }: ComponentProps<typeof StickToBottom>) {
  return (
    <StickToBottom
      className={cn('relative min-h-0 flex-1 overflow-y-hidden', className)}
      initial="instant"
      resize="smooth"
      role="log"
      {...props}
    />
  )
}

export function ConversationContent({
  className,
  ...props
}: ComponentProps<typeof StickToBottom.Content>) {
  return (
    <StickToBottom.Content
      className={cn('flex min-h-full flex-col gap-6 px-4 py-5 sm:px-6', className)}
      {...props}
    />
  )
}

export function ConversationScrollButton() {
  const t = useT()
  const { isAtBottom, scrollToBottom, scrollRef } = useStickToBottomContext()
  // 组件库跟踪消息内容高度。输入区增高时也要跟随底部，保留用户主动上翻的位置。
  useEffect(() => {
    const pane = scrollRef.current
    if (!pane) return
    let height = pane.clientHeight
    const observer = new ResizeObserver(() => {
      if (pane.clientHeight < height)
        void scrollToBottom({ animation: 'instant', preserveScrollPosition: true })
      height = pane.clientHeight
    })
    observer.observe(pane)
    return () => observer.disconnect()
  }, [scrollRef, scrollToBottom])
  return (
    !isAtBottom && (
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t('回到底部')}
        className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-background shadow-md"
        onClick={() => void scrollToBottom()}
      >
        <ArrowDownIcon />
      </Button>
    )
  )
}

export function Suggestion({
  suggestion,
  onClick,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick'> & {
  suggestion: string
  onClick: (value: string) => void
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      title={suggestion}
      className="max-w-full rounded-full px-4 font-normal"
      onClick={() => onClick(suggestion)}
      {...props}
    >
      <span className="truncate">{suggestion}</span>
    </Button>
  )
}
