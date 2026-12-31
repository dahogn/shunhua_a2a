import { locale, useT } from '@/i18n'
import { useQuery } from '@tanstack/react-query'
import { healthSchema } from '@shunhua/contracts'
import { CircleCheck, CircleX, Database, Globe, RefreshCw, Server } from 'lucide-react'
import { Brand } from '@/components/brand'
import { Skeleton } from '@/components/ui/skeleton'
import { ThemeSwitch } from '@/components/theme-switch'
import { LanguageSwitch } from '@/components/language-switch'
import { Button } from '@/components/ui/button'

async function checkHealth() {
  const response = await fetch('/api/health', { signal: AbortSignal.timeout(6000) })
  const result = healthSchema.parse(await response.json())
  if (response.status !== (result.database === 'connected' ? 200 : 503)) {
    throw new Error('Unexpected health response')
  }
  return result
}

export function ServiceStatus() {
  const t = useT()
  const query = useQuery({
    queryKey: ['health'],
    queryFn: checkHealth,
    retry: false,
    networkMode: 'always',
  })
  const api = query.isPending ? null : query.isSuccess
  const db = api ? query.data?.database === 'connected' : null
  const services = [
    { icon: Globe, name: t('Web 前端'), ok: true },
    { icon: Server, name: t('API 服务'), ok: api },
    { icon: Database, name: t('PostgreSQL 数据库'), ok: db },
  ]
  const summary = query.isPending
    ? t('正在检查连接')
    : !api
      ? t('无法连接 API 服务')
      : db
        ? t('所有服务运行正常')
        : t('数据库连接失败')
  const checkedAt = Math.max(query.dataUpdatedAt, query.errorUpdatedAt)

  return (
    <>
      <header className="border-b">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-6">
          <Brand />
          <div className="flex">
            <LanguageSwitch />
            <ThemeSwitch />
          </div>
        </div>
      </header>
      <main className="sh-enter mx-auto max-w-2xl px-5 py-12 sm:py-20">
        <div className="mb-7 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t('服务状态')}</h1>
            <p role="status" className="mt-2 text-sm text-muted-foreground">
              {summary}
            </p>
          </div>
          <Button variant="outline" disabled={query.isFetching} onClick={() => query.refetch()}>
            <RefreshCw aria-hidden className={query.isFetching ? 'motion-safe:animate-spin' : ''} />
            {query.isFetching ? t('检查中') : t('重新检查')}
          </Button>
        </div>
        <ul className="divide-y rounded-xl border bg-card shadow-sm">
          {services.map(({ icon: Icon, name, ok }) => (
            <li key={name} className="flex items-center gap-3 px-5 py-5 text-sm">
              <Icon aria-hidden className="size-5 text-muted-foreground" />
              <span className="mr-auto font-medium">{name}</span>
              {ok === null && query.isPending ? (
                <span aria-busy="true" aria-hidden="true">
                  <Skeleton className="h-4 w-14" />
                </span>
              ) : ok === null ? (
                t('未确认')
              ) : ok ? (
                <span className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                  <CircleCheck aria-hidden className="size-4" />
                  {t('正常')}
                </span>
              ) : (
                <span className="flex items-center gap-2 text-red-700 dark:text-red-400">
                  <CircleX aria-hidden className="size-4" />
                  {t('异常')}
                </span>
              )}
            </li>
          ))}
        </ul>
        {checkedAt > 0 && (
          <p className="mt-4 text-right text-xs text-muted-foreground">
            {t('上次检查 ')}
            {new Date(checkedAt).toLocaleTimeString(locale())}
          </p>
        )}
      </main>
    </>
  )
}
