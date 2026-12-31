import { dateFormat, useT } from '@/i18n'
// Adapted from shadcn-admin Tasks, Copyright (c) 2024 Sat Naing (MIT, apps/web/LICENSE).
import { Fragment, useState, useEffect, useMemo } from 'react'
import { ListFilter } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table'
import { invocationStatuses, type Invocation, type InvocationPage } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DataTablePagination } from '@/components/data-table/pagination'
import { LoadingPagination, LoadingRows } from '@/components/data-table/loading'
import { DataTableColumnHeader } from '@/components/data-table/column-header'
import { api } from '@/lib/api'
import { DataTableToolbar, emptyFilters } from './toolbar'
import { diagnosis } from './diagnosis'
import { outcome } from './format'
import { InvocationSheet } from './detail'
import { ChangeRow, ChangeSheet, pageChanges } from './changes'
import type { InvocationFocus } from '../playground/locator'
import { recordColumns, RecordsHeader } from './loading'

const dateTime = dateFormat({
  dateStyle: 'short',
  timeStyle: 'medium',
  hour12: false,
})
const columnsFor = (
  t: ReturnType<typeof useT>,
  compare: (r: Invocation) => void,
): ColumnDef<Invocation>[] => [
  {
    accessorKey: 'startedAt',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title={t(recordColumns.startedAt)} className="-ms-2" />
    ),
    cell: ({ row }) => (
      <button
        type="button"
        className="cursor-pointer tabular-nums hover:underline"
        aria-haspopup="dialog"
      >
        {dateTime(new Date(row.original.startedAt))}
      </button>
    ),
  },
  {
    accessorKey: 'callerName',
    header: t(recordColumns.callerName),
    cell: ({ row: { original: r } }) => (
      <div className="max-w-46 truncate" title={r.caller}>
        {r.caller.startsWith('user:') ? t('个人') : 'Agent'} · {r.callerName}
      </div>
    ),
  },
  {
    accessorKey: 'targetName',
    header: t(recordColumns.targetName),
    cell: ({ row: { original: r } }) => (
      <div className="flex items-center gap-1">
        <span className="min-w-0 max-w-44" title={r.targetId}>
          <span className="block truncate">{r.targetName}</span>
          {r.agentVersion && (
            <span
              className="block truncate text-xs text-muted-foreground"
              title={t('调用时已同步版本') + ' · ' + r.agentVersion}
            >
              {r.agentVersion}
            </span>
          )}
        </span>
        <Button
          size="icon"
          variant="ghost"
          className="size-7 text-muted-foreground"
          aria-label={t('对照此目标的全部结果 · ') + r.targetName}
          title={t('对照此目标的全部结果')}
          onClick={(e) => {
            e.stopPropagation()
            compare(r)
          }}
        >
          <ListFilter className="size-3.5" />
        </Button>
      </div>
    ),
  },
  {
    accessorKey: 'method',
    header: t(recordColumns.method),
    cell: ({ row }) => <code className="text-xs">{row.original.method}</code>,
  },
  {
    accessorKey: 'status',
    header: t(recordColumns.status),
    cell: ({ row: { original: r } }) => {
      const hint = diagnosis(r)
      return (
        <>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={
                'size-2 rounded-full ' +
                (r.status === 'OK'
                  ? 'bg-teal-600'
                  : r.status === 'RUNNING'
                    ? 'bg-blue-500'
                    : 'bg-destructive')
              }
            />
            {r.status === 'OK' && r.taskState
              ? t('通信成功 · ') + outcome(r)
              : t(invocationStatuses[r.status])}
          </span>
          {hint && r.failure && hint.label !== t(invocationStatuses[r.status]) && (
            <p title={hint.detail} className="mt-0.5 text-xs text-destructive">
              {hint.label}
            </p>
          )}
        </>
      )
    },
  },
  {
    accessorKey: 'durationMs',
    header: ({ column }) => (
      <DataTableColumnHeader
        column={column}
        title={t(recordColumns.durationMs)}
        className="-ms-2"
      />
    ),
    cell: ({ row }) => (row.original.durationMs === null ? '—' : row.original.durationMs + ' ms'),
  },
]

function midnight(day: string, nextDay = false) {
  const date = new Date(day + 'T00:00:00')
  if (nextDay) date.setDate(date.getDate() + 1)
  return date.toISOString()
}

export default function Records({
  target,
  spaceId,
  viewer,
  locate,
}: {
  target?: { id: string; name: string }
  spaceId: string
  viewer: string
  locate: (call: InvocationFocus) => void
}) {
  const t = useT()
  const [selected, setSelected] = useState<Invocation>()
  const [changeId, showChange] = useState<string>()
  const [auto, setAuto] = useState(true)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'startedAt', desc: true }])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 })
  const [filters, setFilters] = useState({ ...emptyFilters, target })
  const [q, search] = useState('')
  const columns = useMemo(
    () =>
      columnsFor(t, (r) => {
        setFilters({ ...emptyFilters, target: { id: r.targetId, name: r.targetName } })
        search('')
        setPagination((p) => ({ ...p, pageIndex: 0 }))
        setSorting([{ id: 'startedAt', desc: true }])
      }),
    [t],
  )
  useEffect(() => {
    const timer = setTimeout(() => search(filters.q.trim()), 250)
    return () => clearTimeout(timer)
  }, [filters.q])
  const { pageIndex, pageSize } = pagination
  const params = new URLSearchParams({
    page: String(pageIndex + 1),
    pageSize: String(pageSize),
    sort: sorting[0].id,
    order: sorting[0].desc ? 'desc' : 'asc',
    ...(/^[0-9a-f]{32}$/i.test(q) ? { traceId: q.toLowerCase() } : { q }),
  })
  if (filters.status) params.set('status', filters.status)
  if (filters.target) params.set('targetId', filters.target.id)
  if (filters.method) params.set('method', filters.method)
  if (filters.from) params.set('from', midnight(filters.from))
  if (filters.to) params.set('to', midnight(filters.to, true))
  const path = 'spaces/' + spaceId + '/invocations?' + params
  const refreshing = auto && pageIndex === 0 && !selected && !changeId
  const query = useQuery({
    queryKey: ['records', viewer, path],
    queryFn: () => api<InvocationPage>(path),
    refetchInterval: refreshing ? 5000 : false,
    refetchOnWindowFocus: refreshing,
    refetchOnReconnect: refreshing,
    gcTime: 0,
  })
  const items = query.isError ? [] : (query.data?.items ?? [])
  const changes = sorting[0].id === 'startedAt' ? pageChanges(items, sorting[0].desc) : undefined
  const activeChange = changeId && items.find((item) => item.change?.id === changeId)?.change
  const table = useReactTable({
    data: items,
    columns,
    rowCount: query.data?.total ?? 0,
    state: { sorting, pagination },
    getRowId: (row) => row.id,
    manualPagination: true,
    manualSorting: true,
    manualFiltering: true,
    enableHiding: false,
    onSortingChange: (update) => {
      setSorting(update)
      setPagination({ ...pagination, pageIndex: 0 })
    },
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <div className="@container/content flex flex-col gap-4 text-sm">
      <RecordsHeader>
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            {t('自动刷新')}
            {auto && (refreshing ? t(' · 5 秒') : t(' · 已暂停'))}
          </label>
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => query.refetch()}
          >
            {t('刷新记录')}
          </Button>
        </div>
      </RecordsHeader>
      <DataTableToolbar
        filters={filters}
        change={(value) => {
          setFilters(value)
          setPagination({ ...pagination, pageIndex: 0 })
        }}
      />
      {query.isError && (
        <p role="alert" className="text-destructive">
          {query.error.message}
        </p>
      )}
      <div className="overflow-hidden rounded-2xl border">
        <Table className="min-w-xl" scrollLabel={t('调用记录表')}>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  return (
                    <TableHead key={header.id} colSpan={header.colSpan} className="px-3">
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  )
                })}
              </TableRow>
            ))}
          </TableHeader>
          {query.isPending ? (
            <LoadingRows columns={table.getVisibleLeafColumns().map((c) => c.id)} />
          ) : (
            <TableBody className="sh-enter">
              {table.getRowModel().rows?.length ? (
                table.getRowModel().rows.map((row) => (
                  <Fragment key={row.id}>
                    {changes?.get(row.id)?.map((change) => (
                      <ChangeRow
                        key={change.id}
                        change={change}
                        columns={columns.length}
                        show={showChange}
                      />
                    ))}
                    <TableRow
                      className="cursor-pointer"
                      data-state={selected?.id === row.id ? 'selected' : undefined}
                      onClick={() => setSelected(row.original)}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id} className="px-3 py-3">
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      ))}
                    </TableRow>
                  </Fragment>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={columns.length} className="h-24 text-center">
                    {t('暂无符合条件的调用')}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          )}
        </Table>
      </div>
      {query.isPending ? (
        <LoadingPagination label={t('正在读取调用记录…')} />
      ) : (
        <DataTablePagination table={table} className="mt-auto" />
      )}
      {selected && (
        <InvocationSheet
          locate={locate}
          viewer={viewer}
          spaceId={spaceId}
          id={selected.id}
          close={() => setSelected(undefined)}
        />
      )}
      {activeChange && <ChangeSheet change={activeChange} close={() => showChange(undefined)} />}
    </div>
  )
}
