import { locale, useT } from '@/i18n'
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query'
import { ChatLoading, Lines } from '@/components/loading'
import { taskStateFromJSON } from '@a2a-js/sdk'
import { History, PanelLeft, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useExpiry } from '@/hooks/use-expiry'
import { client, pollSnapshot, RefreshDelayed, request } from '@/lib/api'
import { RefreshStatus } from '../refresh-status'
import { taskLabel } from '@/lib/a2a/protocol'
import { conversationTitle, replay, type HistoryPage } from './replay'
import { ConversationTurns } from './conversation'
import { ConversationContext } from './locator'

function Earlier({ page }: { page: HistoryPage }) {
  const turns = useMemo(() => replay(page, false), [page])
  return <ConversationTurns turns={turns} />
}

type List = {
  items: (Pick<HistoryPage, 'id' | 'execution' | 'taskState'> & {
    title: string
    titleState: 'available' | 'metadata' | 'expired'
    titleExpiresAt: string | null
    createdAt: string
    updatedAt: string
  })[]
  next: string | null
}

function prune(page: List | HistoryPage, now: number): List | HistoryPage {
  const due = (time: string | null) => time && Date.parse(time) <= now
  if ('items' in page) {
    const items = page.items.map((item) =>
      item.titleState === 'available' && due(item.titleExpiresAt)
        ? { ...item, titleState: 'expired' as const, title: '' }
        : item,
    )
    return { ...page, items }
  }
  const invocations = page.invocations.map((entry) =>
    entry.bodyState === 'available' && due(entry.bodyExpiresAt)
      ? { ...entry, bodyState: 'expired' as const, events: [] }
      : entry,
  )
  return { ...page, invocations }
}

function usePages<T extends List | HistoryPage>(
  path: string,
  enabled = true,
  active?: (page: T) => boolean,
) {
  const query = useInfiniteQuery<T>({
    queryKey: ['playground', path],
    initialPageParam: '',
    queryFn: pollSnapshot(async ({ pageParam, signal }) => {
      const url = path + (pageParam ? '?before=' + encodeURIComponent(String(pageParam)) : '')
      const response = await request(url, 'GET', undefined, { signal })
      const page: T = await response.json()
      if ('invocations' in page && page.execution === 'running')
        page.etag = response.headers.get('ETag') ?? undefined
      return page
    }),
    getNextPageParam: (page) => page.next,
    refetchInterval: ({ state }) =>
      state.error instanceof RefreshDelayed || (active && state.data?.pages.some(active))
        ? 4000
        : false,
    enabled,
    staleTime: Infinity,
    gcTime: 0,
  })
  const pages = query.data?.pages
  const deadline = useMemo(
    () =>
      pages
        ?.flatMap((page) =>
          'items' in page
            ? page.items.map((i) => i.titleState === 'available' && i.titleExpiresAt)
            : page.invocations.map((i) => i.bodyState === 'available' && i.bodyExpiresAt),
        )
        .filter((date): date is string => !!date)
        .sort()[0],
    [pages],
  )
  const due = useExpiry(deadline)
  // 清除已加载页面中的标题和原始帧。离线切换会话或翻页也不能重新读到旧正文。
  useLayoutEffect(() => {
    if (!due) return
    const now = Date.now()
    // 到期清理只改内容。setQueryData 会把拒绝访问或断连中的查询标为成功。
    const cached = client.getQueryCache().find<InfiniteData<List | HistoryPage>>({
      queryKey: ['playground', path],
    })
    if (!cached?.state.data) return
    const data = cached.state.data
    cached.setState({ data: { ...data, pages: data.pages.map((page) => prune(page, now)) } })
  }, [deadline, due, path, pages])
  return query
}

type Selection = { load?: string; current?: string; generation: number }
export type EmbeddedChat = {
  conversationId?: string
  initialText?: string
  picker: (name: string, text: string, disabled: boolean) => ReactNode
  onSaved: (id?: string) => void
  onNew: () => void
}

export type Panel = {
  history?: HistoryPage
  earlier: ReactNode
  menu: ReactNode
  saved: (id?: string) => void
  reset: () => void
}

export function HistoryLayout({
  path,
  embedded,
  canReadBody = true,
  children,
}: {
  path: string
  embedded?: EmbeddedChat
  canReadBody?: boolean
  children: (panel: Panel) => ReactNode
}) {
  const t = useT()
  const base = path + '/playground/conversations'
  const canList = !embedded && canReadBody
  const list = usePages<List>(base, canList, (page) =>
    page.items.some((item) => item.execution === 'running'),
  )
  // 拓扑切换会话时由外层重新挂载。首发回填 ID 不应打断正在接收的流。
  const [selection, setSelection] = useState<Selection | undefined>(() =>
    !canReadBody
      ? { generation: 0 }
      : embedded && {
          load: embedded.conversationId,
          current: embedded.conversationId,
          generation: 0,
        },
  )
  const [collapsed, setCollapsed] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  const drawerId = useId()
  const [open, setOpen] = useState(false)
  const current = selection?.current
  // 列表鉴权失败即卸载内容。恢复后按当前会话重新取详情，包含刚发送的首轮。
  const listDelayed = canList && list.error instanceof RefreshDelayed
  const listFailed = canList && !!list.data && list.isError && !listDelayed
  const load = listFailed ? undefined : selection?.load
  const detail = usePages<HistoryPage>(base + '/' + load, !!load)
  if (listFailed && selection && current && !selection.load)
    setSelection({ ...selection, load: current })
  if (!selection && list.data) {
    const id = list.data.pages[0].items[0]?.id
    setSelection({ load: id, current: id, generation: 0 })
    // 首次体验给对话留足空间，收到第一条响应时保持阅读位置。
    if (!id) setCollapsed(true)
  }
  function select(id?: string) {
    drawer.current?.close()
    if (id && id === current) return
    setSelection({ load: id, current: id, generation: (selection?.generation ?? 0) + 1 })
    if (canList) void list.refetch()
  }
  function saved(id?: string) {
    if (!canReadBody) return
    if (embedded) return embedded.onSaved(id)
    if (id)
      setSelection((prev) =>
        prev && prev.generation === selection?.generation ? { ...prev, current: id } : prev,
      )
    void list.refetch()
  }
  const detailDelayed = detail.error instanceof RefreshDelayed
  const unavailable = listFailed || (!!detail.data && detail.isError && !detailDelayed)
  const reset = embedded?.onNew ?? (() => select())
  const items = unavailable ? [] : (list.data?.pages.flatMap((p) => p.items) ?? [])
  const selected = current && items.find((item) => item.id === current)
  const history = selected
    ? {
        startedAt: selected.createdAt,
        finishedAt: selected.execution === 'idle' ? selected.updatedAt : null,
      }
    : undefined
  const entries = (
    <nav
      aria-label={t('历史会话')}
      className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2"
    >
      {list.isPending ? (
        <Lines label={t('正在读取历史会话…')} className="space-y-6 p-3" />
      ) : (
        !items.length && (
          <p className="px-2 py-4 text-xs text-muted-foreground">{t('发送消息后自动保存对话')}</p>
        )
      )}
      {items.map((item) => (
        <button
          type="button"
          key={item.id}
          aria-current={current === item.id || undefined}
          onClick={() => select(item.id)}
          title={conversationTitle(item)}
          className="block w-full rounded-lg px-3 py-2.5 text-start hover:bg-accent focus-visible:outline-ring aria-current:bg-accent aria-current:font-medium"
        >
          <span className="block truncate">{conversationTitle(item)}</span>
          <span className="mt-1 flex justify-between gap-1 text-xs font-normal text-muted-foreground">
            {new Date(item.updatedAt).toLocaleDateString(locale(), {
              month: 'short',
              day: 'numeric',
            })}
            <span>
              {item.execution === 'running'
                ? t('执行中')
                : item.execution === 'unknown'
                  ? t('结果未知')
                  : item.taskState && taskLabel(taskStateFromJSON(item.taskState))}
            </span>
          </span>
        </button>
      ))}
      {list.hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          disabled={list.isFetching}
          onClick={() => void list.fetchNextPage()}
        >
          {t('更多对话')}
        </Button>
      )}
      {list.isError && !listDelayed && (
        <Button variant="ghost" onClick={() => void list.refetch()}>
          {t('重试加载历史')}
        </Button>
      )}
    </nav>
  )
  const menu = (
    <>
      <Button
        className="order-first hidden @3xl/chat:inline-flex"
        variant="ghost"
        size="icon"
        aria-label={t('历史会话')}
        title={t('历史会话')}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(!collapsed)}
      >
        <PanelLeft />
      </Button>
      <Button
        className="order-first @3xl/chat:hidden"
        variant="ghost"
        size="icon"
        aria-label={t('历史会话')}
        title={t('历史会话')}
        aria-controls={drawerId}
        aria-expanded={open}
        onClick={() => {
          drawer.current?.showModal()
          setOpen(true)
        }}
      >
        <History />
      </Button>
    </>
  )
  const earlier = load && (
    <>
      {detail.hasNextPage && (
        <Button
          size="sm"
          variant="ghost"
          className="self-center"
          disabled={detail.isFetching}
          onClick={() => void detail.fetchNextPage()}
        >
          {detail.isFetchNextPageError ? t('重试加载') : t('查看更早的消息')}
        </Button>
      )}
      {detail.data?.pages
        .slice(1)
        .reverse()
        .map((page) => (
          <Earlier key={page.invocations[0]?.id ?? page.next} page={page} />
        ))}
    </>
  )
  return (
    <div className="@container/chat flex min-h-0 flex-1 text-sm">
      {canList && !collapsed && (
        <aside className="hidden w-52 shrink-0 flex-col border-e bg-sidebar @3xl/chat:flex">
          <h3 className="px-5 pt-5 pb-1 text-xs font-medium text-muted-foreground">
            {t('历史会话')}
          </h3>
          {entries}
        </aside>
      )}
      {canList && (
        <dialog
          ref={drawer}
          id={drawerId}
          aria-label={t('历史会话')}
          onClose={() => setOpen(false)}
          onClick={(event) => {
            if (event.target === drawer.current) drawer.current.close()
          }}
          className="m-0 h-dvh max-h-none w-72 max-w-[85vw] bg-background text-foreground backdrop:bg-black/45"
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between border-b px-4 py-2">
              <h3 className="font-medium">{t('历史会话')}</h3>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('关闭历史')}
                onClick={() => drawer.current?.close()}
              >
                <X />
              </Button>
            </div>
            {open && entries}
          </div>
        </dialog>
      )}
      {unavailable || !selection || (load && !detail.data) ? (
        (canList && list.isError) || detail.isError ? (
          <div className="m-auto p-6 text-center text-muted-foreground">
            <p role="alert">{t('无法加载历史会话')}</p>
            <Button
              variant="ghost"
              onClick={() => void (canList && list.isError ? list : detail).refetch()}
            >
              {t('重试')}
            </Button>
            <Button variant="outline" onClick={reset}>
              {t('新对话')}
            </Button>
          </div>
        ) : (
          <ChatLoading />
        )
      ) : (
        <div key={selection.generation} className="sh-enter flex min-w-0 flex-1 flex-col">
          <RefreshStatus delayed={listDelayed || detailDelayed}>
            <ConversationContext value={current ? { id: current, history } : undefined}>
              {children({
                history: detail.data?.pages[0],
                earlier,
                menu: canList ? menu : null,
                saved,
                reset,
              })}
            </ConversationContext>
          </RefreshStatus>
        </div>
      )}
    </div>
  )
}
