// Adapted from vercel/ai-elements, packages/elements/src/artifact.tsx.
// Copyright 2023 Vercel, Inc. Apache-2.0. Semantic section and compact layout.
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Artifact({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      className={cn(
        'flex min-w-0 shrink-0 flex-col rounded-lg border bg-card shadow-xs [overflow-wrap:anywhere]',
        className,
      )}
      {...props}
    />
  )
}

export function ArtifactHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-t-lg border-b bg-muted/50 px-3 py-2',
        className,
      )}
      {...props}
    />
  )
}

export function ArtifactContent({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('min-w-0 space-y-3 p-3', className)} {...props} />
}
