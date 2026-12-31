import { useEffect, useId, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Plus, Search, SearchX } from 'lucide-react'
import type { ListedSpace, SpaceDiscovery, Workspace } from '@shunhua/contracts'
import { ActionDialog } from '@/components/action-dialog'
import { ListLoading } from '@/components/loading'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { api, client } from '@/lib/api'
import { Flight } from './overview/illustration'
import { JoinedSpaces, PublicSpaceCard } from './space-cards'

type Props = { workspace: Workspace; open: (id: string) => void }

function JoinAction({ space }: { space: ListedSpace }) {
  const t = useT()
  const field = useId()
  const { request, name } = space
  const path = 'spaces/' + space.id + '/join-requests'
  if (request && !request.rejected)
    return (
      <ActionDialog
        trigger={
          <>
            {t('撤回申请')}
            <span className="sr-only">{name}</span>
          </>
        }
        title={t('撤回申请')}
        detail={t('确认撤回加入「{{name}}」的申请？', { name })}
        variant="outline"
        size="sm"
        confirm={t('确认撤回')}
        run={() => api(path + '/' + request.id, 'DELETE')}
      />
    )
  return (
    <ActionDialog
      trigger={
        <>
          <Plus aria-hidden />
          {request ? t('重新申请') : t('申请加入')}
          <span className="sr-only">{name}</span>
        </>
      }
      title={t('申请加入「{{name}}」', { name })}
      detail={t(
        '空间管理者会看到你的姓名、邮箱和申请说明。通过后，你将成为普通成员，空间成员可以看到你的姓名和邮箱。',
      )}
      variant="outline"
      size="sm"
      confirm={t('提交申请')}
      run={(_, data) => api(path, 'POST', { note: data.get('note') })}
    >
      <label htmlFor={field}>{t('申请说明（选填）')}</label>
      <textarea
        className="field mt-2 block resize-y text-sm"
        id={field}
        name="note"
        rows={3}
        maxLength={200}
        placeholder={t('简单介绍你的团队和加入目的')}
      />
    </ActionDialog>
  )
}

function SpaceResults({ workspace, open, q }: Props & { q: string }) {
  const t = useT()
  const filter = useId()
  const [onlyRequests, setOnlyRequests] = useState(false)
  const [position, move] = useState({ q, page: 1 })
  const page = position.q === q ? position.page : 1
  const setPage = (page: number) => move({ q, page })
  const params = new URLSearchParams({
    q,
    page: String(page),
    scope: onlyRequests ? 'requests' : 'all',
  })
  // 成员关系或邀请改变时立即刷新，翻页和切换筛选时保留卡片布局。
  const excluded = [...workspace.memberships, ...workspace.invitations].map(({ space }) => space.id)
  const { data, error, refetch, isPlaceholderData } = useQuery({
    queryKey: ['discover', workspace.user.id, params.toString(), excluded],
    queryFn: ({ signal }) =>
      api<SpaceDiscovery>('spaces/discover?' + params, 'GET', undefined, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 15000,
    gcTime: 0,
  })
  // 审批可能先被面板轮询读到。同步侧栏后再从新卡片进入，避免回到原空间。
  const memberships = new Set(workspace.memberships.map(({ space }) => space.id))
  const joined = data?.joined.filter(({ id }) => memberships.has(id))
  const missingMembership = !isPlaceholderData && joined?.length !== data?.joined.length
  useEffect(() => {
    if (missingMembership) void client.invalidateQueries({ queryKey: ['me'] })
  }, [missingMembership])
  return (
    <>
      {!error && !!joined?.length && <JoinedSpaces spaces={joined} open={open} />}
      <section aria-busy={isPlaceholderData}>
        <div className="mb-3.5 flex items-center gap-3">
          <h2 className="me-auto flex items-center gap-2 text-lg font-semibold">
            {t('公开空间')}{' '}
            {data && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {data.total}
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              id={filter}
              className="size-4 cursor-pointer accent-primary"
              checked={onlyRequests}
              onChange={(e) => {
                setPage(1)
                setOnlyRequests(e.target.checked)
              }}
            />
            <label htmlFor={filter} className="cursor-pointer">
              {t('仅看我的申请')}
            </label>
          </div>
        </div>
        {error ? (
          <p role="alert">
            {error.message}
            <Button variant="link" onClick={() => refetch()}>
              {t('重试')}
            </Button>
          </p>
        ) : !data ? (
          <ListLoading label={t('正在读取空间…')} />
        ) : data.items.length ? (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18.5rem),1fr))] gap-4">
            {data.items.map((item) => (
              <li key={item.id} className="min-w-0">
                <PublicSpaceCard space={item}>
                  <JoinAction
                    key={item.request ? item.request.id + ':' + item.request.rejected : 'new'}
                    space={item}
                  />
                </PublicSpaceCard>
              </li>
            ))}
          </ul>
        ) : (
          <div
            role="status"
            className="flex flex-col items-center gap-2 rounded-3xl border border-dashed px-6 py-10 text-center"
          >
            {q ? (
              <SearchX aria-hidden className="mb-3 size-7 text-muted-foreground" />
            ) : (
              <div aria-hidden>
                <Flight className="w-28" />
              </div>
            )}
            <p className="text-sm font-medium">
              {q
                ? t('没有匹配的公开空间')
                : onlyRequests
                  ? t('暂无加入申请')
                  : t('暂无可申请的公开空间')}
            </p>
            {!q && !onlyRequests && (
              <p className="text-sm text-muted-foreground">
                {t('团队公开展示空间后，你就可以在这里申请加入。')}
              </p>
            )}
          </div>
        )}
        {data && data.total > data.pageSize && (
          <div className="mt-4 flex items-center justify-end gap-3">
            <Button
              size="sm"
              variant="outline"
              disabled={data.page === 1}
              onClick={() => setPage(data.page - 1)}
            >
              {t('上一页')}
            </Button>
            <span className="text-xs tabular-nums">
              {data.page} / {Math.ceil(data.total / data.pageSize)}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={data.page * data.pageSize >= data.total}
              onClick={() => setPage(data.page + 1)}
            >
              {t('下一页')}
            </Button>
          </div>
        )}
      </section>
    </>
  )
}

export default function DiscoverSpaces({ workspace, open }: Props) {
  const t = useT()
  const searchId = useId()
  const [input, setInput] = useState('')
  const [q, search] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => search(input.trim()), 250)
    return () => clearTimeout(timer)
  }, [input])
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold tracking-tight">{t('发现空间')}</h1>
        <search className="relative w-[22rem]">
          <label className="sr-only" htmlFor={searchId}>
            {t('搜索空间')}
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 start-4 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            id={searchId}
            name="q"
            type="search"
            maxLength={128}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={input}
            onChange={(event) => setInput(event.currentTarget.value)}
            placeholder={t('搜索空间名称、简介或所有者')}
            className="field h-10 rounded-full border-transparent bg-muted ps-10 text-sm focus-visible:bg-background"
          />
        </search>
      </div>
      <SpaceResults workspace={workspace} open={open} q={q} />
    </div>
  )
}
