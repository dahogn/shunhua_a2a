import { dateFormat, useT } from '@/i18n'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ListLoading } from '@/components/loading'
import { auditDetail, auditLabel } from './audit'
import type { AdminLog, AdminLogList, LoginLog } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'

const dateTime = dateFormat({
  dateStyle: 'short',
  timeStyle: 'short',
  hour12: false,
})

export function formatDate(value: string | null) {
  return value ? dateTime(new Date(value)) : '—'
}

function LogRow({ entry }: { entry: AdminLog | LoginLog }) {
  const t = useT()
  return (
    <li className="grid gap-1.5 px-4 py-3 break-all @2xl/logs:grid-cols-[10rem_1fr]">
      <time dateTime={entry.createdAt} className="text-muted-foreground tabular-nums">
        {formatDate(entry.createdAt)}
      </time>
      {'success' in entry ? (
        <div className="space-y-1">
          <p>
            <span
              className={entry.success ? 'text-teal-700 dark:text-teal-300' : 'text-destructive'}
            >
              {entry.success ? t('登录成功') : t('登录失败')}
            </span>
            {' · '}
            {entry.email}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {entry.ipAddress ?? t('未知 IP')} · {entry.userAgent ?? t('未知设备')}
          </p>
        </div>
      ) : (
        <div className="space-y-1">
          <p className="font-medium">{auditLabel(entry.action)}</p>
          <p className="text-muted-foreground">
            {t('操作人 · ')}
            {entry.actorEmail ?? entry.actorId}
            {(entry.targetEmail || entry.targetId) && (
              <span className="ml-3">
                {t('对象 · ')}
                {entry.targetEmail ?? entry.targetId}
              </span>
            )}
          </p>
          {entry.detail && <p className="whitespace-pre-wrap">{auditDetail(entry)}</p>}
          {entry.reason && (
            <p>
              {t('原因 · ')}
              {entry.reason}
            </p>
          )}
        </div>
      )}
    </li>
  )
}

export function Logs({ kind, userId }: { kind: 'login' | 'audit'; userId?: string }) {
  const t = useT()
  const [input, setInput] = useState('')
  const [q, search] = useState('')
  const [page, setPage] = useState(1)
  useEffect(() => {
    const timer = setTimeout(() => {
      search(input.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [input])
  const title = kind === 'login' ? t('登录日志') : t('操作日志')
  const pageSize = userId ? 10 : 20
  const params = new URLSearchParams({ kind, q, page: String(page), pageSize: String(pageSize) })
  if (userId) params.set('userId', userId)
  const path = 'admin/logs?' + params
  const query = useQuery({
    queryKey: ['users', path],
    queryFn: () => api<AdminLogList>(path),
    gcTime: 0,
  })
  const data = query.data
  return (
    <section className="@container/logs space-y-4 text-sm">
      {!userId && <h1 className="mb-6 text-3xl font-semibold tracking-tight">{title}</h1>}
      <div className="flex items-center justify-between gap-2">
        <Input
          type="search"
          aria-label={t('搜索{{title}}', { title })}
          maxLength={255}
          className="max-w-sm"
          placeholder={
            kind === 'login' ? t('搜索邮箱、IP 或设备') : t('搜索操作、详情、原因或用户 ID')
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <Button variant="outline" disabled={query.isFetching} onClick={() => query.refetch()}>
          {t('刷新日志')}
        </Button>
      </div>
      {query.error ? (
        <p role="alert" className="text-destructive">
          {query.error.message}
        </p>
      ) : !data ? (
        <ListLoading label={t('正在读取日志…')} />
      ) : (
        <>
          {data.items.length ? (
            <ol className="sh-enter divide-y rounded-xl border">
              {data.items.map((entry) => (
                <LogRow key={entry.id} entry={entry} />
              ))}
            </ol>
          ) : (
            <p className="text-muted-foreground">{t('暂无符合条件的日志')}</p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-muted-foreground">
              {t('共 {{count}} 条 · 第 {{page}} 页', { count: data.total, page })}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(page - 1)}
              disabled={page <= 1}
            >
              {t('上一页')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(page + 1)}
              disabled={page * pageSize >= data.total}
            >
              {t('下一页')}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
