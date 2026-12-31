import { useT } from '@/i18n'
import type { ReactNode } from 'react'
import { LoadingPagination, LoadingRows } from '@/components/data-table/loading'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableHead, TableHeader, TableRow } from '@/components/ui/table'

export const recordColumns = {
  startedAt: '开始时间',
  callerName: '调用方',
  targetName: '目标智能体',
  method: '操作',
  status: '状态',
  durationMs: '耗时',
} as const

export function RecordsHeader({ children }: { children: ReactNode }) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">{t('调用记录')}</h1>
        <p className="mt-3 text-muted-foreground">
          {t('选择一条调用，查看消息、协议报文和调用信息。')}
        </p>
      </div>
      {children}
    </div>
  )
}

export function RecordsLoading() {
  const t = useT()
  return (
    <div className="flex flex-col gap-4 text-sm">
      <RecordsHeader>
        <div aria-busy="true" aria-hidden="true">
          <Skeleton className="h-8 w-52 rounded-full" />
        </div>
      </RecordsHeader>
      <div aria-busy="true" aria-hidden="true" className="flex flex-wrap gap-2">
        <Skeleton className="h-8 w-full rounded-full sm:w-56" />
        <Skeleton className="h-8 w-20 rounded-full" />
        <Skeleton className="h-8 w-20 rounded-full" />
        <Skeleton className="h-8 w-80 max-w-full rounded-full" />
      </div>
      <div className="overflow-hidden rounded-2xl border">
        <Table className="min-w-xl">
          <TableHeader>
            <TableRow>
              {Object.values(recordColumns).map((title) => (
                <TableHead key={title} className="px-3">
                  {t(title)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <LoadingRows columns={Object.keys(recordColumns)} />
        </Table>
      </div>
      <LoadingPagination label={t('正在加载调用记录…')} />
    </div>
  )
}
