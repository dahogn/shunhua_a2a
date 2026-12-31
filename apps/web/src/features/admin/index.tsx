import { locale, useT } from '@/i18n'
// Adapted from shadcn-admin Tasks, Copyright (c) 2024 Sat Naing (MIT, apps/web/LICENSE).
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
} from '@tanstack/react-table'
import { Plus, Search, X } from 'lucide-react'
import type { AdminUser, AdminUserList } from '@shunhua/contracts'
import { DataTableColumnHeader } from '@/components/data-table/column-header'
import { DataTablePagination } from '@/components/data-table/pagination'
import { LoadingPagination, LoadingRows } from '@/components/data-table/loading'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SelectField, SelectItem } from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { AdminTab } from '../home'
import { Person } from '../person'
import { Registration, Security } from './identity'
import { ExportUsers, ImportUsers } from './import-users'
import { Logs, formatDate } from './logs'
import { UserDetail } from './detail'
import { EditUser, StatusDialog, UserActions, UserStatus } from './actions'

export default function Admin({ tab, viewer }: { tab: AdminTab; viewer: string }) {
  if (tab === '注册与邀请') return <Registration />
  if (tab === '安全设置') return <Security />
  if (tab === '登录日志' || tab === '操作日志')
    return <Logs key={tab} kind={tab === '登录日志' ? 'login' : 'audit'} />
  return <Users viewer={viewer} />
}

const labels = {
  total: '用户总数',
  active: '账号正常',
  disabled: '已停用',
  departed: '已离开',
  created: '近 7 天新增',
  recent: '近 7 天登录',
} as const

function Summary({ stats }: { stats?: AdminUserList['stats'] }) {
  const t = useT()
  return (
    <dl className="grid grid-cols-3 gap-y-4 rounded-2xl border py-4 @3xl/content:grid-cols-6">
      {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
        <div
          key={key}
          className="border-l px-3 first:border-0 @max-3xl/content:nth-4:border-0 @md/content:px-5"
        >
          <dt className="text-xs text-muted-foreground">{t(labels[key])}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums @sm/content:text-2xl">
            {stats?.[key]?.toLocaleString(locale()) ?? '—'}
          </dd>
        </div>
      ))}
    </dl>
  )
}

const initial = { q: '', status: '', role: '', from: '', to: '' }

const visibility: Record<string, string> = {
  select: 'w-9 pl-3',
  name: 'w-full max-w-0',
  role: '@max-xl/content:hidden',
  spaceCount: '@max-2xl/content:hidden',
  createdAt: '@max-5xl/content:hidden',
  lastLoginAt: '@max-3xl/content:hidden',
  actions: 'pr-3 whitespace-normal',
}

function userColumns(
  viewer: string,
  show: (id: string) => void,
  t: ReturnType<typeof useT>,
): ColumnDef<AdminUser>[] {
  return [
    {
      id: 'select',
      header: ({ table }) => (
        <input
          type="checkbox"
          aria-label={t('选择本页普通用户')}
          disabled={!table.getRowModel().rows.some((row) => row.getCanSelect())}
          checked={table.getIsAllPageRowsSelected()}
          ref={(el) => {
            if (el) el.indeterminate = table.getIsSomePageRowsSelected()
          }}
          onChange={table.getToggleAllPageRowsSelectedHandler()}
        />
      ),
      cell: ({ row }) => (
        <input
          type="checkbox"
          aria-label={t('选择 {{email}}', { email: row.original.email })}
          checked={row.getIsSelected()}
          disabled={!row.getCanSelect()}
          onChange={row.getToggleSelectedHandler()}
        />
      ),
    },
    {
      accessorKey: 'name',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('用户')} className="-ml-3" />
      ),
      cell: ({ row: { original: user } }) => (
        <button
          className="block w-full cursor-pointer text-left hover:underline @max-sm/content:[&_[aria-hidden]]:hidden"
          onClick={() => show(user.id)}
          aria-haspopup="dialog"
        >
          <Person user={user} />
        </button>
      ),
    },
    {
      accessorKey: 'role',
      header: t('平台角色'),
      cell: ({ row }) => (row.original.role === 'ADMIN' ? t('平台管理员') : t('普通用户')),
    },
    {
      id: 'status',
      header: t('状态'),
      cell: ({ row }) => <UserStatus user={row.original} />,
    },
    { accessorKey: 'spaceCount', header: t('空间数') },
    {
      accessorKey: 'createdAt',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('注册时间')} className="-ml-3" />
      ),
      cell: ({ row }) => formatDate(row.original.createdAt),
    },
    {
      accessorKey: 'lastLoginAt',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('最近登录')} className="-ml-3" />
      ),
      cell: ({ row }) => formatDate(row.original.lastLoginAt),
    },
    {
      id: 'actions',
      header: t('操作'),
      cell: ({ row }) => <UserActions user={row.original} viewer={viewer} show={show} />,
    },
  ]
}

function boundary(day: string, nextDay = false) {
  const date = new Date(day + 'T00:00:00')
  if (nextDay) date.setDate(date.getDate() + 1)
  return date.toISOString()
}

function Users({ viewer }: { viewer: string }) {
  const t = useT()
  const [detail, show] = useState<string>()
  const [creating, create] = useState(false)
  const [filters, setFilters] = useState(initial)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'createdAt', desc: true }])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 })
  const [rowSelection, setSelection] = useState<RowSelectionState>({})
  const [q, search] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => search(filters.q.trim()), 250)
    return () => clearTimeout(timer)
  }, [filters.q])
  const params = new URLSearchParams({
    page: String(pagination.pageIndex + 1),
    pageSize: String(pagination.pageSize),
    sort: sorting[0].id,
    order: sorting[0].desc ? 'desc' : 'asc',
  })
  if (q) params.set('q', q)
  if (filters.status) params.set('status', filters.status)
  if (filters.role) params.set('role', filters.role)
  if (filters.from) params.set('from', boundary(filters.from))
  if (filters.to) params.set('to', boundary(filters.to, true))
  const path = 'admin/users?' + params
  const query = useQuery({
    queryKey: ['users', viewer, path],
    queryFn: () => api<AdminUserList>(path),
    gcTime: 0,
    refetchInterval: detail || creating || Object.keys(rowSelection).length ? false : 15000,
  })
  const data = query.isError ? undefined : query.data
  const reset = () => {
    setSelection({})
    setPagination({ ...pagination, pageIndex: 0 })
  }
  const columns = useMemo(() => userColumns(viewer, show, t), [viewer, t])
  const table = useReactTable({
    data: data?.items ?? [],
    columns,
    rowCount: data?.total ?? 0,
    state: { sorting, pagination, rowSelection },
    manualPagination: true,
    manualSorting: true,
    manualFiltering: true,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.id,
    onSortingChange: (update) => {
      setSorting(update)
      reset()
    },
    onPaginationChange: (update) => {
      setPagination(update)
      setSelection({})
    },
    enableRowSelection: ({ original: u }) => u.role === 'USER' && u.id !== viewer && !u.departedAt,
    onRowSelectionChange: setSelection,
  })
  const selected = table
    .getSelectedRowModel()
    .rows.filter((row) => row.getCanSelect())
    .map((row) => row.original)
  return (
    <section className="@container/content flex flex-col gap-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">{t('用户管理')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <ImportUsers />
          <ExportUsers query={params.toString()} />
          <Button onClick={() => create(true)}>
            <Plus />
            {t('添加用户')}
          </Button>
        </div>
      </div>
      <Summary stats={data?.stats} />
      <Toolbar
        value={filters}
        change={(next) => {
          setFilters(next)
          reset()
        }}
      />
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-muted px-4 py-2">
          <span className="mr-auto">{t('本页已选 {{count}} 人', { count: selected.length })}</span>
          {[true, false].map((disabled) => {
            const users = selected.filter((u) => u.disabled !== disabled)
            return (
              users.length > 0 && (
                <StatusDialog
                  key={String(disabled)}
                  users={users}
                  disabled={disabled}
                  batch
                  onSuccess={() => setSelection({})}
                />
              )
            )
          })}
          <Button variant="ghost" size="sm" onClick={() => setSelection({})}>
            {t('取消选择')}
          </Button>
        </div>
      )}
      <div className="overflow-hidden rounded-2xl border">
        <Table className="[&_input[type=checkbox]]:size-4 [&_input]:align-middle [&_input]:accent-primary">
          <TableHeader className="bg-muted/40">
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id}>
                {group.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={cn('@3xl/content:px-4', visibility[header.column.id])}
                  >
                    {flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          {query.isPending ? (
            <LoadingRows
              columns={table.getVisibleLeafColumns().map((c) => c.id)}
              visibility={visibility}
            />
          ) : (
            <TableBody className="sh-enter">
              {table.getRowModel().rows.map((row) => (
                <TableRow key={row.id} data-state={row.getIsSelected() ? 'selected' : undefined}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className={cn('py-3 @3xl/content:px-4', visibility[cell.column.id])}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          )}
        </Table>
        {!query.isPending && !data?.items.length && (
          <div className="flex flex-wrap items-center justify-center gap-2 border-t p-8 text-muted-foreground">
            {query.error ? (
              <>
                <p role="alert" className="text-destructive">
                  {query.error.message}
                </p>
                <Button variant="outline" onClick={() => query.refetch()}>
                  {t('重试')}
                </Button>
              </>
            ) : (
              <p role="status">{t('没有找到符合条件的用户')}</p>
            )}
          </div>
        )}
      </div>
      {query.isPending ? (
        <LoadingPagination label={t('正在读取用户…')} />
      ) : (
        <DataTablePagination table={table} />
      )}
      {creating && <EditUser close={() => create(false)} />}
      {detail && <UserDetail viewer={viewer} id={detail} close={() => show(undefined)} />}
    </section>
  )
}

type Filters = typeof initial
function Toolbar({ value, change }: { value: Filters; change: (next: Filters) => void }) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative w-full @2xl/content:max-w-xs @2xl/content:min-w-56 @2xl/content:flex-1">
        <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
        <Input
          className="pl-9"
          type="search"
          maxLength={128}
          aria-label={t('搜索用户')}
          placeholder={t('姓名、邮箱、ID、工号、部门或机构')}
          value={value.q}
          onChange={(e) => change({ ...value, q: e.target.value })}
        />
      </label>
      <SelectField
        className="h-9 w-fit min-w-28 rounded-full"
        aria-label={t('平台角色')}
        value={value.role}
        emptyLabel={t('全部角色')}
        onValueChange={(role) => change({ ...value, role })}
      >
        <SelectItem value="ADMIN">{t('平台管理员')}</SelectItem>
        <SelectItem value="USER">{t('普通用户')}</SelectItem>
      </SelectField>
      <SelectField
        className="h-9 w-fit min-w-28 rounded-full"
        aria-label={t('账号状态')}
        value={value.status}
        emptyLabel={t('全部状态')}
        onValueChange={(status) => change({ ...value, status })}
      >
        <SelectItem value="active">{t('账号正常')}</SelectItem>
        <SelectItem value="disabled">{t('已停用')}</SelectItem>
        <SelectItem value="departed">{t('已离开')}</SelectItem>
      </SelectField>
      <div className="flex max-w-full items-center gap-1 text-muted-foreground">
        <span className="mr-1 shrink-0 text-xs @max-sm/content:w-6">{t('注册时间')}</span>
        <Input
          type="date"
          aria-label={t('注册开始日期')}
          className="w-36 px-2 text-sm @max-sm/content:px-1 @max-sm/content:text-xs"
          max={value.to}
          value={value.from}
          onChange={(e) => change({ ...value, from: e.target.value })}
        />
        {t('至')}
        <Input
          type="date"
          aria-label={t('注册结束日期')}
          className="w-36 px-2 text-sm @max-sm/content:px-1 @max-sm/content:text-xs"
          min={value.from}
          value={value.to}
          onChange={(e) => change({ ...value, to: e.target.value })}
        />
      </div>
      {Object.values(value).some(Boolean) && (
        <Button variant="ghost" size="sm" onClick={() => change(initial)}>
          {t('重置')}
          <X />
        </Button>
      )}
    </div>
  )
}
