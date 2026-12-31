import { useT } from '@/i18n'
import { Loading, Skeleton } from './ui/skeleton'
import { cn } from '@/lib/utils'

export function Lines({
  label,
  className,
  rows = 3,
}: {
  label: string
  className?: string
  rows?: number
}) {
  return (
    <Loading label={label} className={cn('space-y-3 py-1', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={['w-2/3', 'w-11/12', 'w-1/2'][i % 3]} />
      ))}
    </Loading>
  )
}

export function ListLoading({ label, avatar = false }: { label: string; avatar?: boolean }) {
  return (
    <Loading label={label} className="divide-y rounded-xl border bg-card">
      {['w-24', 'w-32', 'w-20', 'w-28'].map((width) => (
        <div key={width} className="flex items-center gap-3 p-4 sm:px-5">
          {avatar && <Skeleton className="size-9 shrink-0 rounded-full" />}
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className={cn('max-w-full', width)} />
            <Skeleton className="h-2.5 w-48 max-w-full" />
          </div>
          <Skeleton className="h-6 w-16" />
        </div>
      ))}
    </Loading>
  )
}

export function FormLoading({ label, fields = 3 }: { label: string; fields?: number }) {
  return (
    <Loading label={label} className="space-y-5">
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="space-y-2.5">
          <Skeleton className={i % 2 ? 'w-24' : 'w-16'} />
          <Skeleton className="h-10 rounded-lg" />
        </div>
      ))}
    </Loading>
  )
}

export function ChatLoading() {
  const t = useT()
  return (
    <Loading
      label={t('正在加载对话…')}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-hidden p-4"
    >
      <Skeleton className="h-5 w-36" />
      <Skeleton className="h-10 w-2/5 self-end rounded-2xl" />
      <div className="space-y-3">
        <Skeleton className="w-4/5" />
        <Skeleton className="w-3/5" />
      </div>
      <div className="mt-auto flex min-h-20 items-end justify-between rounded-2xl border p-3">
        <Skeleton className="h-6 w-24 rounded-full" />
        <Skeleton className="size-8 rounded-full" />
      </div>
    </Loading>
  )
}
