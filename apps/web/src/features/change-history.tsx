import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AgentChangePage, AgentDetail } from '@shunhua/contracts'
import { Lines } from '@/components/loading'
import { Button } from '@/components/ui/button'
import { DetailsSummary } from '@/components/ui/details-summary'
import { useT } from '@/i18n'
import { api, client } from '@/lib/api'
import { changeDate, changeTitle, ChangeView } from './changes'

export function ChangeHistory({ path }: { path: string }) {
  const t = useT()
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['changes', path, page],
    queryFn: ({ signal }) =>
      api<AgentChangePage>(path + '/changes?page=' + page, 'GET', undefined, { signal }),
    refetchInterval: 15000,
    gcTime: 0,
  })
  const synced = page === 1 && query.data?.items.find((change) => change.syncedAt)?.syncedAt
  useEffect(() => {
    if (!synced) return
    const queryKey = ['agent', path]
    const current = client.getQueryData<AgentDetail>(queryKey)
    if (current && current.syncedAt < synced) void client.invalidateQueries({ queryKey })
  }, [path, synced])
  if (query.isError) return <p role="alert">{query.error.message}</p>
  if (query.isPending) return <Lines label={t('正在读取变更历史…')} rows={4} />
  const pages = Math.ceil(query.data.total / 20)
  return (
    <div className="space-y-4">
      <p className="text-xs leading-5 text-muted-foreground">
        {t('按首次检测到卡片变化的时间排列。实际部署时间由服务方确认。')}
      </p>
      {!query.data.total && <p>{t('暂无变更记录')}</p>}
      <ol className="ms-1.5 border-s">
        {query.data.items.map((change, index) => (
          <li key={change.id} className="relative pb-5 ps-5 last:pb-0">
            <span
              aria-hidden
              className={
                'absolute -start-1 top-1 size-2 rounded-full ring-4 ring-background ' +
                (change.risky ? 'bg-amber-500' : 'bg-muted-foreground/60')
              }
            />
            <time
              dateTime={change.detectedAt}
              className="block text-xs tabular-nums text-muted-foreground"
            >
              {changeDate(new Date(change.detectedAt))}
            </time>
            <details open={index === 0}>
              <DetailsSummary className="py-2">{changeTitle(change)}</DetailsSummary>
              <ChangeView change={change} compact />
            </details>
          </li>
        ))}
      </ol>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 border-t pt-3 text-xs">
          {t('第 {{page}} / {{pages}} 页', { page, pages })}
          <Button
            size="sm"
            variant="outline"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            {t('上一页')}
          </Button>
          <Button
            size="sm"
            variant="outline"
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
