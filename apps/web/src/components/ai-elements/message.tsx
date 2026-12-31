// Adapted from vercel/ai-elements, packages/elements/src/message.tsx.
// Copyright 2023 Vercel, Inc. Apache-2.0. Local roles, responsive sizing and theme.
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Message({
  className,
  from,
  ...props
}: ComponentProps<'div'> & { from: 'user' | 'assistant' }) {
  return (
    <div
      className={cn(
        'group flex w-full min-w-0 max-w-[95%] flex-col gap-1 [overflow-wrap:anywhere]',
        from === 'user' ? 'is-user ms-auto items-end' : 'is-assistant items-start',
        className,
      )}
      {...props}
    />
  )
}

export function MessageContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'flex min-w-0 max-w-full flex-col gap-2 text-sm text-foreground',
        'group-[.is-user]:rounded-2xl group-[.is-user]:rounded-ee-sm group-[.is-user]:bg-muted group-[.is-user]:px-4 group-[.is-user]:py-2.5',
        className,
      )}
      {...props}
    />
  )
}
