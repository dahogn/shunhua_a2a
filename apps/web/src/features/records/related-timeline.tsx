import { dateFormat, useT } from '@/i18n'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import type { InvocationDetail, InvocationPage } from '@shunhua/contracts'
import { Lines } from '@/components/loading'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { outcome, time } from './format'

const pageSize = 10
const date = dateFormat({ dateStyle: 'short' })

export function RelatedTimeline({
  record,
  viewer,
  open,
}: {
  record: InvocationDetail
  viewer: string
  open: (id: string) => void
}) {
  const t = useT()
  const [page, setPage] = useState(1)
  const params = new URLSearchParams({
    relatedTo: record.id,
    page: String(page),
    pageSize: String(pageSize),
    order: 'asc',
  })
  const path = 'spaces/' + record.spaceId + '/invocations?' + params
  const query = useQuery({
    queryKey: ['records', viewer, path],
    queryFn: () => api<InvocationPage>(path),
    refetchInterval: ({ state: { data } }) =>
      record.status === 'RUNNING' || data?.items.some((r) => r.status === 'RUNNING') ? 3000 : false,
    gcTime: 0,
  })
  if (query.isPending) return <Lines label={t('正在读取关联调用…')} rows={4} />
  if (query.isError) return <p role="alert">{query.error.message}</p>
  const { total, items } = query.data
  const pages = Math.ceil(total / pageSize)
  return (
    <div className="space-y-3 pt-2 pe-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {t('可见调用 · ')}
          {total}
        </h3>
        <Button
          variant="ghost"
          size="sm"
          disabled={query.isFetching}
          onClick={() => query.refetch()}
        >
          {t('刷新')}
        </Button>
      </div>
      {record.traceId && (
        <p className="text-xs text-muted-foreground">
          Trace ID <code className="select-all text-foreground">{record.traceId}</code>
        </p>
      )}
      <p className="text-xs leading-5 text-muted-foreground">
        {t('同一追踪按 Trace ID 匹配。只有网关核验的委托才标记上下游。')}
        {record.bodyState === 'restricted'
          ? t('当前权限仅显示追踪与委托。')
          : t('同一任务还需核对调用方、目标与任务编号。')}
      </p>
      <ol aria-label={t('按开始时间排列的关联调用')} className="space-y-1">
        {items.map((r) => {
          const current = record.id === r.id
          const relations = current
            ? [t('当前调用')]
            : [
                r.id === record.parentInvocationId && t('已核验上游'),
                r.parentInvocationId === record.id && t('已核验下游'),
                r.sameTask && t('同一任务'),
                r.traceId && record.traceId === r.traceId && t('同一追踪'),
              ].filter(Boolean)
          const start = new Date(r.startedAt)
          return (
            <li key={r.id}>
              <button
                type="button"
                disabled={current}
                onClick={() => open(r.id)}
                aria-current={current ? 'step' : undefined}
                className="flex w-full items-center gap-2 rounded-lg border border-transparent px-3 py-2 text-start enabled:cursor-pointer enabled:hover:bg-muted focus-visible:ring-2 disabled:border-border disabled:bg-muted/60"
              >
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap justify-between gap-x-3 text-xs">
                    <span className="font-medium text-teal-700 dark:text-teal-300">
                      {relations.join(' · ')}
                    </span>
                    <time dateTime={r.startedAt} className="tabular-nums text-muted-foreground">
                      {date(start)} {time(start)}
                    </time>
                  </span>
                  <span className="block font-medium">
                    {r.callerName} → {r.targetName}
                  </span>
                  <span className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                    <code>{r.method}</code>
                    <span
                      className={
                        r.status !== 'OK' && r.status !== 'RUNNING' ? 'text-destructive' : undefined
                      }
                    >
                      {outcome(r)}
                    </span>
                    {r.durationMs !== null && (
                      <span className="tabular-nums">{r.durationMs} ms</span>
                    )}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden
                  className={current ? 'invisible size-4' : 'size-4 text-muted-foreground'}
                />
              </button>
            </li>
          )
        })}
      </ol>
      {(pages > 1 || page > 1) && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            {t('上一页')}
          </Button>
          {t('第 {{page}} / {{pages}} 页', { page, pages })}
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            {t('下一页')}
          </Button>
        </div>
      )}
    </div>
  )
}
