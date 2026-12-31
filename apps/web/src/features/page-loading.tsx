import { useT } from '@/i18n'
import { Brand } from '@/components/brand'
import { FormLoading } from '@/components/loading'
import { Loading, Skeleton } from '@/components/ui/skeleton'

export const agentGrid = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,21rem),1fr))] gap-5'
export const workspacePadding = 'mx-auto px-5 py-8 sm:px-8 sm:py-11 xl:px-12'
export const workspaceColumns =
  'md:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[15.5rem_minmax(0,1fr)]'

export function AgentCards() {
  return (
    <div className={agentGrid}>
      {['w-2/3', 'w-1/2', 'w-3/4', 'w-3/5', 'w-4/5', 'w-2/5'].map((width) => (
        <article key={width} className="space-y-5 rounded-[1.5rem] border bg-card p-5 xl:p-6">
          <header className="flex items-center gap-3">
            <Skeleton className="size-12 rounded-2xl" />
            <div className="flex-1 space-y-2.5">
              <Skeleton className={'h-4 ' + width} />
              <Skeleton className="h-2.5 w-2/5" />
            </div>
          </header>
          <div className="space-y-2.5">
            <Skeleton />
            <Skeleton className="w-4/5" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-6 w-16 rounded-full" />
            <Skeleton className="h-6 w-20 rounded-full" />
          </div>
          <Skeleton className="w-1/3" />
          <footer className="flex items-center justify-between border-t pt-4">
            <Skeleton className="w-12" />
            <Skeleton className="h-8 w-24 rounded-full" />
          </footer>
        </article>
      ))}
    </div>
  )
}

export function WorkspaceLoading() {
  const t = useT()
  return (
    <Loading label={t('正在连接工作空间…')} className={'min-h-svh md:grid ' + workspaceColumns}>
      <aside className="flex flex-col gap-4 px-4 pt-3 md:bg-sidebar md:py-4">
        <div className="md:mb-8 md:pl-2">
          <Brand />
        </div>
        <Skeleton className="ms-3 hidden w-16 md:block" />
        <div className="flex gap-1 overflow-hidden md:flex-col">
          {['w-24', 'w-16', 'w-20'].map((width) => (
            <div key={width} className="flex h-10 shrink-0 items-center gap-3 px-3">
              <Skeleton className="size-6 rounded-full" />
              <Skeleton className={width} />
            </div>
          ))}
        </div>
      </aside>
      <main className="min-w-0">
        <header className="flex h-16 items-center gap-[3%] border-b px-4">
          <Skeleton className="hidden size-5 md:block" />
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-3.5 w-[10%]" />
          ))}
          <Skeleton className="ms-auto size-7 shrink-0 rounded-full" />
        </header>
        <div className={workspacePadding + ' max-w-[86rem]'}>
          <div className="mb-8 flex flex-wrap items-center gap-3">
            <Skeleton className="me-auto h-8 w-40" />
            <Skeleton className="h-10 w-24 rounded-full" />
          </div>
          <Skeleton className="h-28 rounded-2xl" />
          <div className="mt-8 grid gap-8 lg:grid-cols-2">
            <Skeleton className="h-56 rounded-2xl" />
            <Skeleton className="h-56 rounded-2xl" />
          </div>
        </div>
      </main>
    </Loading>
  )
}

export function AuthLoading() {
  const t = useT()
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex h-16 items-center px-[clamp(18px,3.3vw,64px)] md:h-18">
        <Brand />
      </header>
      <main className="grid flex-1 place-items-center px-6 pb-[12svh]">
        <div className="w-full max-w-sm">
          <FormLoading label={t('正在加载账号页面…')} />
        </div>
      </main>
    </div>
  )
}
