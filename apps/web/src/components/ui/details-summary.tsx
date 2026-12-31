import type { ComponentProps } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export function DetailsSummary({ className, children, ...props }: ComponentProps<'summary'>) {
  return (
    <summary
      className={cn(
        'flex cursor-pointer list-none items-center justify-between gap-2 rounded-md font-medium transition-colors hover:text-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden',
        className,
      )}
      {...props}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
      <ChevronDown
        aria-hidden
        className="size-[1.15em] shrink-0 text-muted-foreground motion-safe:transition-transform [details[open]>summary>&]:rotate-180"
      />
    </summary>
  )
}
