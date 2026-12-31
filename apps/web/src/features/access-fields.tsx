import { useT } from '@/i18n'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/copy-button'
import { cn } from '@/lib/utils'

export function Address({
  label,
  value,
  open = false,
  compact = false,
}: {
  label: string
  value: string
  open?: boolean
  compact?: boolean
}) {
  const t = useT()
  if (compact)
    return (
      <div className="flex shrink-0 items-center gap-1 focus-within:text-foreground">
        <label className="relative">
          <input
            readOnly
            aria-label={label}
            value={value}
            title={value}
            onFocus={(event) => event.target.select()}
            className="peer absolute inset-0 size-full cursor-text rounded-sm bg-transparent text-transparent focus:bg-background focus:text-foreground focus:outline-2 focus:outline-ring"
          />
          <span className="peer-focus:invisible">{label}</span>
        </label>
        <CopyButton label={label} value={value} />
      </div>
    )
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="text-xs font-medium">{label}</div>
      <div className="flex items-center rounded-md border border-transparent bg-muted/75 px-1 py-0.5 focus-within:border-ring">
        <div className="relative min-w-0 flex-1">
          <input
            readOnly
            aria-label={label}
            value={value}
            title={value}
            onFocus={(e) => e.target.select()}
            className="w-full truncate bg-transparent px-2 font-mono text-xs outline-none"
          />
        </div>
        {open && (
          <Button asChild size="icon" variant="ghost" className="size-8">
            <a
              href={value}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('打开{{label}}', { label })}
            >
              <ExternalLink />
            </a>
          </Button>
        )}
        <CopyButton label={label} value={value} />
      </div>
    </div>
  )
}

export function Snippet({ label, code, prose }: { label: string; code: string; prose?: boolean }) {
  return (
    <div className={cn('min-w-0', prose && 'rounded-lg bg-muted/75 px-4 pt-1.5 pb-3')}>
      <div
        className={cn(
          'flex items-center justify-between gap-2 text-xs font-medium',
          prose && 'mb-1 -me-2 text-muted-foreground',
        )}
      >
        {label}
        <CopyButton value={code} label={label} />
      </div>
      <pre
        className={cn(
          'whitespace-pre-wrap',
          prose
            ? 'font-sans text-[13px] leading-relaxed [overflow-wrap:anywhere]'
            : 'max-h-96 overflow-auto overscroll-contain rounded-lg bg-muted p-3 text-xs leading-5 break-all',
        )}
      >
        {code}
      </pre>
    </div>
  )
}
