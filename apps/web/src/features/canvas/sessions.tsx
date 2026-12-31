import { useT } from '@/i18n'
import { useState } from 'react'
import { Lines } from '@/components/loading'
import { useExpiry } from '@/hooks/use-expiry'
import { useInfiniteQuery, useMutation } from '@tanstack/react-query'
import { taskStateFromJSON } from '@a2a-js/sdk'
import { Archive, ArchiveRestore, Ellipsis, Pencil, Search, Trash2 } from 'lucide-react'
import { ActionDialog } from '@/components/action-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { taskLabel } from '@/lib/a2a/protocol'
import { api, client } from '@/lib/api'
import { cn } from '@/lib/utils'
import { conversationTitle, type HistoryPage } from '../playground/replay'

type Session = Pick<HistoryPage, 'id' | 'taskState' | 'execution'> & {
  title: string
  titleState: 'available' | 'metadata' | 'expired'
  titleExpiresAt: string | null
  targetId: string
  createdAt: string
  updatedAt: string
  target: { name: string }
}
type Page = { items: Session[]; next: string | null }

type EntryProps = {
  item: Session
  active: boolean
  archived: boolean
  busy: boolean
  open: () => void
  edit: () => void
  toggle: () => void
  remove: () => void
}

function Entry({ item, active, archived, busy, open, edit, toggle, remove }: EntryProps) {
  const t = useT()
  const expired = useExpiry(item.titleExpiresAt)
  const title = expired ? t('正文已到期') : conversationTitle(item)
  const running = item.execution === 'running'
  const status = running
    ? t('执行中')
    : item.execution === 'unknown'
      ? t('结果未知')
      : item.taskState && taskLabel(taskStateFromJSON(item.taskState))
  return (
    <div
      className={cn(
        'group/session flex items-center rounded-xl pe-1 hover:bg-accent/60 has-[[data-state=open]]:bg-accent',
        active && 'bg-accent',
      )}
    >
      <button
        type="button"
        onClick={open}
        title={title + ' · ' + item.target.name}
        aria-current={active || undefined}
        className="min-w-0 flex-1 rounded-xl py-2 pe-1 ps-3 text-start focus-visible:outline-ring"
      >
        <span className="block truncate font-medium">{title}</span>
        <span className="mt-1 flex items-center justify-between gap-1.5 text-xs text-muted-foreground">
          <span className="truncate">{item.target.name}</span>
          {status && (
            <span className={cn('shrink-0', running && 'text-emerald-700 dark:text-emerald-400')}>
              {status}
            </span>
          )}
        </span>
      </button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('管理会话 ') + title}
            className={cn(
              'size-8 text-muted-foreground hover:bg-foreground/10',
              !active &&
                'md:pointer-fine:opacity-0 group-hover/session:opacity-100 group-focus-within/session:opacity-100 data-[state=open]:opacity-100',
            )}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8} className="rounded-xl p-1.5">
          <DropdownMenuItem
            className="rounded-lg p-2"
            disabled={busy || expired || item.titleState !== 'available'}
            onSelect={edit}
          >
            <Pencil />
            {t('重命名')}
          </DropdownMenuItem>
          <DropdownMenuItem className="rounded-lg p-2" disabled={busy} onSelect={toggle}>
            {archived ? (
              <>
                <ArchiveRestore />
                {t('恢复会话')}
              </>
            ) : (
              <>
                <Archive />
                {t('归档')}
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="rounded-lg p-2 text-destructive focus:text-destructive"
            disabled={busy || running}
            onSelect={remove}
          >
            <Trash2 />
            {t('删除')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

type Props = {
  space: string
  viewer: string
  current?: string
  select: (session: Session) => void
  removed: (id: string) => void
}

export function Sessions({ space, viewer, current, select, removed }: Props) {
  const t = useT()
  const [deleting, setDeleting] = useState<Session>()
  const [search, setSearch] = useState('')
  const [archived, setArchived] = useState(false)
  const [editing, setEditing] = useState<string>()
  const q = search.trim()
  const path = 'spaces/' + space + '/conversations'
  const key = ['conversations', viewer, space]
  const list = useInfiniteQuery({
    queryKey: [...key, archived, q],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams()
      if (q) params.set('q', q)
      if (archived) params.set('archived', 'true')
      if (pageParam) params.set('before', pageParam)
      return api<Page>(path + '?' + params)
    },
    getNextPageParam: (page) => page.next,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.items.some((item) => item.execution === 'running'),
      )
        ? 4000
        : false,
    gcTime: 0,
  })
  const change = useMutation({
    mutationFn: ({ id, data }: { id: string; data: { title: string } | { archived: boolean } }) =>
      api(path + '/' + id, 'PATCH', data),
    onSuccess: async () => {
      setEditing(undefined)
      await client.invalidateQueries({ queryKey: key })
    },
  })
  const items = list.isError ? [] : (list.data?.pages.flatMap((page) => page.items) ?? [])
  const expired = useExpiry(items.find((s) => s.id === editing)?.titleExpiresAt)
  return (
    <nav aria-label={t('历史会话')} className="flex h-full min-h-0 flex-col text-sm">
      <div className="space-y-2 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="rounded-full bg-background ps-9"
            aria-label={t('搜索会话')}
            placeholder={t('搜索标题或智能体')}
            type="search"
            maxLength={100}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setEditing(undefined)
            }}
          />
        </div>
      </div>
      <div className="flex gap-1 px-3 pb-2">
        {[false, true].map((value) => (
          <Button
            key={String(value)}
            variant="ghost"
            size="sm"
            aria-pressed={value === archived}
            className="flex-1 rounded-full text-xs text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
            onClick={() => {
              setArchived(value)
              setEditing(undefined)
            }}
          >
            {value ? t('已归档') : t('最近会话')}
          </Button>
        ))}
      </div>
      <div
        key={String(archived) + q}
        className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-2 pb-3"
      >
        {change.error && (
          <p className="px-2 text-xs text-destructive" role="alert">
            {change.error.message}
          </p>
        )}
        {list.isError ? (
          <Button variant="ghost" className="w-full" onClick={() => void list.refetch()}>
            {t('重试加载会话')}
          </Button>
        ) : list.isPending ? (
          <Lines label={t('正在加载会话…')} className="space-y-6 p-3" />
        ) : (
          !items.length && (
            <p role="status" className="px-2 py-4 text-center text-xs text-muted-foreground">
              {q
                ? t('未找到匹配的会话')
                : archived
                  ? t('暂无归档会话')
                  : t('发送消息后，会话会显示在这里')}
            </p>
          )
        )}
        {items.map((item) =>
          editing === item.id && !expired && item.titleState === 'available' ? (
            <form
              key={item.id}
              className="space-y-2 rounded-lg bg-muted p-2"
              onSubmit={(event) => {
                event.preventDefault()
                const title = String(new FormData(event.currentTarget).get('title')).trim()
                if (title && !change.isPending) change.mutate({ id: item.id, data: { title } })
              }}
            >
              <Input
                aria-label={t('会话标题')}
                name="title"
                defaultValue={item.title}
                maxLength={100}
                className="bg-background"
                autoFocus
                required
                pattern=".*\S.*"
                onFocus={(event) => event.target.select()}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                    event.stopPropagation()
                    setEditing(undefined)
                  }
                }}
              />
              <div className="flex justify-end gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditing(undefined)}
                >
                  {t('取消')}
                </Button>
                <Button type="submit" size="sm" disabled={change.isPending}>
                  {t('保存')}
                </Button>
              </div>
            </form>
          ) : (
            <Entry
              key={item.id}
              item={item}
              active={current === item.id}
              archived={archived}
              busy={change.isPending}
              open={() => select(item)}
              edit={() => setEditing(item.id)}
              remove={() => setDeleting(item)}
              toggle={() => change.mutate({ id: item.id, data: { archived: !archived } })}
            />
          ),
        )}
        {list.hasNextPage && !list.isError && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full"
            disabled={list.isFetching}
            onClick={() => void list.fetchNextPage()}
          >
            {t('更多会话')}
          </Button>
        )}
      </div>
      {deleting && (
        <ActionDialog
          title={t('删除会话')}
          detail={t(
            '确定删除与「{{name}}」的这次会话？删除后无法恢复。空间调用记录仍按留存策略保存。',
            { name: deleting.target.name },
          )}
          danger
          confirm={t('确认删除')}
          onClose={() => setDeleting(undefined)}
          run={async () => {
            await api(path + '/' + deleting.id, 'DELETE')
            removed(deleting.id)
          }}
        />
      )}
    </nav>
  )
}
