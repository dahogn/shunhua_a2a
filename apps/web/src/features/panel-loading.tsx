import { Suspense, type ReactElement, type ReactNode } from 'react'
import { CatchBoundary } from '@tanstack/react-router'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/button'
import { ChatLoading, ListLoading } from '@/components/loading'
import { Loading, Skeleton } from '@/components/ui/skeleton'
import type { AdminTab } from './home'

function PanelError() {
  const t = useT()
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 py-4 text-sm">
      {t('这部分内容加载失败。')}
      <Button type="button" variant="outline" size="sm" onClick={() => location.reload()}>
        {t('刷新页面')}
      </Button>
    </div>
  )
}

// 模块下载失败时保留导航和其他表单。切换面板时清除上一项的错误。
export function LazyPanel({ children, fallback }: { children: ReactElement; fallback: ReactNode }) {
  return (
    <CatchBoundary getResetKey={() => children.type} errorComponent={PanelError}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </CatchBoundary>
  )
}

export function AdminLoading({ tab }: { tab: AdminTab }) {
  const t = useT()
  return (
    <section className="@container/content space-y-5">
      <h1 className="text-3xl font-semibold tracking-tight">{t(tab)}</h1>
      {tab === '用户管理' && (
        <div
          aria-busy="true"
          aria-hidden="true"
          className="grid grid-cols-3 gap-4 rounded-2xl border p-4 @3xl/content:grid-cols-6"
        >
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="space-y-3 py-1">
              <Skeleton className="w-16 max-w-full" />
              <Skeleton className="h-5 w-9" />
            </div>
          ))}
        </div>
      )}
      <ListLoading label={t('正在加载{{tab}}…', { tab: t(tab) })} avatar={tab === '用户管理'} />
    </section>
  )
}

export function CanvasLoading() {
  return (
    <section className="grid h-[calc(100dvh-4rem)] min-h-96 grid-rows-2 max-md:h-[calc(100dvh-11rem)] lg:grid-cols-[1fr_31%] lg:grid-rows-1">
      <div className="flex min-h-0 flex-col">
        <div
          aria-busy="true"
          aria-hidden="true"
          className="flex h-12 items-center gap-3 border-b px-3"
        >
          <Skeleton className="h-8 w-24 rounded-full" />
          <Skeleton className="h-8 w-32 rounded-full" />
        </div>
        <div className="grid flex-1 place-items-center bg-muted/20">
          <CanvasProgress />
        </div>
        <div aria-busy="true" aria-hidden="true" className="border-t p-4">
          <Skeleton className="h-14" />
        </div>
      </div>
      <div className="flex min-h-0 flex-col border-t lg:border-s lg:border-t-0">
        <div
          aria-busy="true"
          aria-hidden="true"
          className="flex h-12 shrink-0 items-center border-b px-3"
        >
          <Skeleton className="h-8 w-40 rounded-full" />
        </div>
        <ChatLoading />
      </div>
    </section>
  )
}

export function CanvasProgress({ layout = false }: { layout?: boolean }) {
  const t = useT()
  const label = layout ? t('正在布局…') : t('正在加载调用拓扑…')
  return (
    <div className="grid justify-items-center gap-3 text-sm text-muted-foreground">
      <span aria-hidden="true">{label}</span>
      <Loading label={label}>
        <Skeleton className="h-1.5 w-32 rounded-full" />
      </Loading>
    </div>
  )
}
