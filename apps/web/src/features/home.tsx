import { docsUrl, useT } from '@/i18n'
import { lazy, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { onlineManager, useQuery } from '@tanstack/react-query'
import { Link, Navigate } from '@tanstack/react-router'
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Compass,
  Inbox,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react'
import type { Workspace } from '@shunhua/contracts'
import type { InvocationFocus } from './playground/locator'
import { Brand, BrushStroke } from '@/components/brand'
import { Illustration } from './overview/illustration'
import { ActionDialog } from '@/components/action-dialog'
import { Lines, ListLoading } from '@/components/loading'
import { Button } from '@/components/ui/button'
import { Retention } from '@/lib/retention'
import { ThemeSwitch } from '@/components/theme-switch'
import { LanguageSwitch } from '@/components/language-switch'
import { api, getWorkspace, pollSnapshot, refreshAccess, RefreshDelayed } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AccountMenu } from './account-menu'
import { FirstPassword } from './account-settings'
import { saveWorkspacePreference, startPages, useWorkspaceStart } from './workspace-preferences'
import { SpaceRow } from './space-row'
import { CreateSpace } from './space-listing'
import { SpaceOverview, DemoButton } from './space-overview'
import { RecordsLoading } from './records/loading'
import { AdminLoading, CanvasLoading, LazyPanel } from './panel-loading'
import { WorkspaceLoading, workspaceColumns, workspacePadding } from './page-loading'
import { RefreshStatus } from './refresh-status'

const Agents = lazy(() => import('./agents').then((m) => ({ default: m.Agents })))
const Developer = lazy(() => import('./developer').then((m) => ({ default: m.Developer })))
const Members = lazy(() => import('./members').then((m) => ({ default: m.Members })))
const Records = lazy(() => import('./records'))
const Canvas = lazy(() => import('./canvas'))
const Admin = lazy(() => import('./admin'))
const DiscoverSpaces = lazy(() => import('./discover-spaces'))

export function WorkspacePage() {
  const t = useT()
  // 浏览器离线时 Query 会暂停轮询，发送框不能等到下一次请求失败才暂停。
  const online = useSyncExternalStore(onlineManager.subscribe, () => onlineManager.isOnline())
  const query = useQuery<Workspace | null>({
    queryKey: ['me'],
    queryFn: pollSnapshot(getWorkspace),
    gcTime: 0,
    refetchInterval: (q) => (q.state.data ? 15000 : false),
  })
  const delayed = query.error instanceof RefreshDelayed
  if (query.isError && !delayed)
    return (
      <main className="grid min-h-svh place-content-center gap-4">
        <p role="alert">{t('连接失败，请检查服务状态。')}</p>
        <Button onClick={() => query.refetch()}>{t('重新连接')}</Button>
        <Button asChild variant="link">
          <Link to="/">{t('返回官网')}</Link>
        </Button>
      </main>
    )
  if (query.isPending) return <WorkspaceLoading />
  if (query.data?.user.mustChangePassword)
    return <FirstPassword key={query.data.user.id} user={query.data.user} />
  return query.data ? (
    <RefreshStatus delayed={delayed || !online}>
      <Dashboard key={query.data.user.id} data={query.data} />
    </RefreshStatus>
  ) : (
    <Navigate to="/login" replace />
  )
}

const tabs = [...startPages, '开发者设置', '空间设置'] as const
export type SpaceTab = (typeof tabs)[number]
const adminTabs = ['用户管理', '注册与邀请', '登录日志', '操作日志', '安全设置'] as const
export type AdminTab = (typeof adminTabs)[number]

function useSpaceSidebar(userId: string, defaultCollapsed: boolean) {
  const key = 'shunhua.sidebar.' + userId
  const [preference, setPreference] = useState<boolean | undefined>(() => {
    try {
      const value = localStorage.getItem(key)
      if (value === 'collapsed' || value === 'expanded') return value === 'collapsed'
    } catch {
      // 禁用本地存储时仍可在当前页面切换。
    }
  })
  const collapsed = preference ?? defaultCollapsed
  function toggle() {
    setPreference(!collapsed)
    try {
      localStorage.setItem(key, collapsed ? 'expanded' : 'collapsed')
    } catch {
      // 浏览器可能限制写入偏好。
    }
  }
  return { collapsed, toggle }
}

function Dashboard({ data }: { data: Workspace }) {
  const t = useT()
  const { user, memberships, invitations } = data
  const start = useWorkspaceStart(user.id, memberships)
  const [selected, select] = useState(start.spaceId)
  const [discovering, discover] = useState(false)
  const admin = selected === 'admin' && user.role === 'ADMIN' && !discovering
  const [tab, setTab] = useState<SpaceTab>(start.page)
  const [created, setCreated] = useState<string>()
  const [adminTab, setAdminTab] = useState<AdminTab>('用户管理')
  const active = discovering ? '发现空间' : admin ? adminTab : tab
  const topology = active === '调用拓扑'
  const { collapsed, toggle } = useSpaceSidebar(user.id, topology)
  const [focus, setFocus] = useState<InvocationFocus>()
  const [agent, setAgent] = useState<{ id: string; name: string }>()
  const [previous, setPrevious] = useState(memberships)
  const [notice, setNotice] = useState<{ name: string; next?: string }>()
  function navigate(next: SpaceTab, target?: { id: string; name: string }) {
    setTab(next)
    setAgent(target)
    setFocus(undefined)
    setCreated(undefined)
  }
  function locate(call: InvocationFocus) {
    if (call.spaceId !== space?.id) return
    navigate('调用拓扑')
    // 详情可能附带完整报文。切换视图仅保留定位信息，正文按当前权限重新读取。
    const { id, spaceId, targetId, method, startedAt, finishedAt, personalConversation, replay } =
      call
    setFocus({ id, spaceId, targetId, method, startedAt, finishedAt, personalConversation, replay })
  }
  function openSpace(id: string, page: SpaceTab = '空间概览') {
    discover(false)
    navigate(page)
    setNotice(undefined)
    select(id)
  }
  const membership = memberships.find((m) => m.space.id === selected) ?? memberships[0]
  const space = membership?.space
  useEffect(() => {
    if (admin || (selected && selected !== space?.id)) return
    saveWorkspacePreference(user.id, 'last', space?.id ?? '')
  }, [user.id, admin, selected, space?.id])
  const checked = useRef(space)
  useEffect(() => {
    const before = checked.current
    checked.current = space
    // 画布使用订阅内的权限版本。其他页面随会话检查更新，包括暂停刷新的记录。
    if (
      !topology &&
      space &&
      before?.id === space.id &&
      before.accessRevision !== space.accessRevision
    )
      refreshAccess(user.id, space.id)
  }, [space, topology, user.id])
  // 在渲染下一空间前清除旧视图。创建或接受邀请时，选中的新 ID 可能还在等待刷新。
  if (previous !== memberships) {
    setPrevious(memberships)
    const current = selected ? previous.find((m) => m.space.id === selected) : previous[0]
    if (current && !memberships.some((m) => m.space.id === current.space.id)) {
      select(space?.id)
      navigate('空间概览')
      setNotice({ name: current.space.name, next: space?.name })
    }
  }
  const onboarding = !space && !admin && !discovering
  const rail = !onboarding && collapsed
  const create = <CreateSpace rail={rail} onboarding={onboarding} open={openSpace} />
  const discovery = (
    <Button
      variant={onboarding ? 'outline' : 'ghost'}
      title={t('发现空间')}
      aria-current={discovering ? 'page' : undefined}
      className={cn(
        !onboarding &&
          'h-10 justify-start gap-4 rounded-xl px-4 aria-[current=page]:bg-accent aria-[current=page]:font-semibold',
        rail && 'md:justify-center md:px-0',
      )}
      onClick={() => discover(true)}
    >
      <Compass aria-hidden />
      <span className={rail ? 'md:sr-only' : undefined}>{t('发现空间')}</span>
    </Button>
  )
  const dashboard = (
    <div
      className={cn(
        'min-h-svh',
        !onboarding && 'md:grid',
        rail ? 'md:grid-cols-[4rem_minmax(0,1fr)]' : !onboarding && workspaceColumns,
      )}
    >
      <aside
        data-rail={rail}
        className={cn(
          'group/sidebar grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-y-3 px-4 pt-3',
          rail && 'md:px-3',
          onboarding
            ? 'md:gap-x-5 md:px-[clamp(22px,3.3vw,64px)] md:pt-5'
            : 'md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:items-stretch md:gap-4 md:self-start md:bg-sidebar md:py-4',
        )}
      >
        <div
          className={cn(
            'contents',
            !onboarding &&
              'md:-m-1 md:flex md:min-h-0 md:flex-col md:gap-1 md:overflow-y-auto md:overscroll-contain md:p-1',
          )}
        >
          <div
            className={cn('mr-auto', rail ? 'md:mb-4 md:pl-1' : !onboarding && 'md:mb-8 md:pl-2')}
          >
            <Brand compact={rail} />
          </div>
          {!onboarding && (
            <div className="order-1 col-span-full flex items-center justify-between md:contents">
              {discovery}
              {memberships.length > 0 && (
                <nav aria-label={t('我的空间')} className="min-w-0 flex-1 pr-2 md:mt-5 md:pr-0">
                  <h2 className="mb-3 px-3 text-xs font-medium text-muted-foreground max-md:hidden md:group-data-[rail=true]/sidebar:hidden">
                    {t('我的空间')}
                  </h2>
                  <div className="flex gap-1 max-md:overflow-x-auto md:flex-col">
                    {memberships.map(({ space: item, role, pendingRequests }) => (
                      <SpaceRow
                        key={item.id + role}
                        space={item}
                        role={role}
                        active={!discovering && !admin && space?.id === item.id}
                        open={() => openSpace(item.id, topology ? '调用拓扑' : '空间概览')}
                        pending={pendingRequests}
                        review={() => openSpace(item.id, '空间设置')}
                      />
                    ))}
                  </div>
                </nav>
              )}
              <div
                className={
                  rail
                    ? 'md:[&>button]:w-full'
                    : 'md:[&>button]:w-full md:[&>button]:justify-start md:[&>button]:gap-4 md:[&>button]:pl-4'
                }
              >
                {create}
              </div>
            </div>
          )}
        </div>
        <Button
          asChild
          variant="ghost"
          className={cn(
            'max-md:size-9 max-md:rounded-full',
            !onboarding && 'md:mt-auto md:self-start',
            rail && 'md:size-10 md:p-0',
          )}
        >
          <a
            href={docsUrl()}
            target="_blank"
            rel="noopener"
            aria-label={t('文档中心')}
            title={t('文档中心')}
          >
            <BookOpen />
            <span className="max-md:hidden group-data-[rail=true]/sidebar:hidden">
              {t('文档中心')}
            </span>
            <ArrowUpRight className="text-muted-foreground max-md:hidden group-data-[rail=true]/sidebar:hidden" />
          </a>
        </Button>
        <div
          className={cn(
            'flex shrink-0 items-center justify-between gap-2',
            !onboarding && 'md:border-t md:pt-4',
          )}
        >
          <AccountMenu
            user={user}
            memberships={memberships}
            openAdmin={() => {
              discover(false)
              setAdminTab('用户管理')
              select('admin')
            }}
          />
          {onboarding && (
            <>
              <LanguageSwitch />
              <ThemeSwitch />
            </>
          )}
        </div>
      </aside>
      <main className="min-w-0">
        {!onboarding && (
          <header className="@container flex min-h-16 items-center justify-between gap-2 border-b px-4 text-sm text-muted-foreground">
            <Button
              className="me-2 hidden md:inline-flex"
              variant="ghost"
              size="icon"
              aria-label={rail ? t('展开空间侧栏') : t('收起空间侧栏')}
              title={rail ? t('展开空间侧栏') : t('收起空间侧栏')}
              aria-expanded={!rail}
              onClick={toggle}
            >
              {rail ? <PanelLeftOpen /> : <PanelLeftClose />}
            </Button>
            {discovering ? (
              <Button variant="ghost" size="sm" className="me-auto" onClick={() => discover(false)}>
                <ArrowLeft aria-hidden />
                {t('返回')}
              </Button>
            ) : admin || space ? (
              <nav
                aria-label={admin ? t('平台管理') : t('空间功能')}
                className={cn(
                  'grid flex-1 grid-cols-3 gap-x-1 @min-[35rem]:flex @min-[35rem]:gap-x-[clamp(1rem,3cqw,2.75rem)]',
                  admin && 'max-sm:[&_button]:text-xs',
                )}
              >
                {(admin ? adminTabs : tabs).map((label) => (
                  <Button
                    key={label}
                    variant="ghost"
                    size="sm"
                    aria-pressed={active === label}
                    className="h-10 rounded-none px-0 text-[13px] hover:bg-transparent hover:text-link aria-pressed:font-semibold aria-pressed:text-foreground @min-[35rem]:h-14 @min-[35rem]:text-sm dark:hover:bg-transparent"
                    onClick={() => {
                      if (admin) setAdminTab(label as AdminTab)
                      else navigate(label as SpaceTab)
                    }}
                  >
                    <span className="relative py-1">
                      <span className="@max-[49rem]:hidden">{t(label)}</span>
                      <span className="@min-[49rem]:hidden">
                        {t(label, { context: 'compact' })}
                      </span>
                      {active === label && (
                        <span className="text-ring [&_svg]:max-h-[6px]">
                          <BrushStroke />
                        </span>
                      )}
                    </span>
                  </Button>
                ))}
              </nav>
            ) : (
              t('我的空间')
            )}
            <div className="flex shrink-0">
              <LanguageSwitch />
              <ThemeSwitch />
            </div>
          </header>
        )}
        {notice && !discovering && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 border-b bg-muted/50 px-5 py-2 text-sm sm:px-8 xl:px-12"
          >
            <span className="break-all">
              {notice.next
                ? t('「{{name}}」已不可用，已切换到「{{next}}」。', notice)
                : t('「{{name}}」已不可用。', notice)}
            </span>
            <Button
              size="icon"
              variant="ghost"
              aria-label={t('关闭提示')}
              onClick={() => setNotice(undefined)}
            >
              <X />
            </Button>
          </div>
        )}
        {topology && space ? (
          <LazyPanel fallback={<CanvasLoading />}>
            <Canvas
              key={space.id}
              viewer={user.id}
              space={space}
              focus={focus?.spaceId === space.id ? focus : undefined}
            />
          </LazyPanel>
        ) : (
          <div
            className={
              workspacePadding +
              ' ' +
              (discovering
                ? 'max-w-[72rem]'
                : admin || tab === '调用记录' || tab === '智能体' || tab === '空间概览'
                  ? 'max-w-[86rem]'
                  : 'max-w-5xl')
            }
          >
            {!admin && invitations.length > 0 && (
              <section className="mb-8 rounded-xl border bg-muted/40 p-5">
                <h2 className="flex items-center gap-2 font-medium">
                  <Inbox size={18} />
                  {t('空间邀请')}
                </h2>
                {invitations.map(({ id, space: item }) => {
                  const url = 'spaces/' + item.id + '/invitations/' + id
                  return (
                    <div key={id} className="mt-4 flex flex-wrap items-center gap-2 text-sm">
                      <span className="mr-auto break-all">{item.name}</span>
                      <ActionDialog
                        trigger={t('拒绝')}
                        variant="ghost"
                        size="sm"
                        title={t('拒绝邀请')}
                        detail={t('确认拒绝加入「{{name}}」？', { name: item.name })}
                        confirm={t('确认拒绝')}
                        run={() => api(url, 'DELETE')}
                      />
                      <ActionDialog
                        trigger={t('接受邀请')}
                        size="sm"
                        title={t('加入空间')}
                        detail={t(
                          '加入「{{name}}」后，空间成员可以看到你的姓名和邮箱。网关按空间留存策略记录通信，获授权成员可查看历史记录。请勿传输未经授权的敏感信息。',
                          { name: item.name },
                        )}
                        confirm={t('确认加入')}
                        run={async () => {
                          await api(url + '/accept', 'POST')
                          openSpace(item.id)
                        }}
                      />
                    </div>
                  )
                })}
              </section>
            )}
            {discovering ? (
              <LazyPanel fallback={<ListLoading label={t('正在读取空间…')} />}>
                <DiscoverSpaces workspace={data} open={openSpace} />
              </LazyPanel>
            ) : admin ? (
              <LazyPanel fallback={<AdminLoading tab={adminTab} />}>
                <Admin viewer={user.id} tab={adminTab} />
              </LazyPanel>
            ) : space ? (
              tab === '空间概览' ? (
                <SpaceOverview
                  key={space.id}
                  viewer={user.id}
                  space={space}
                  navigate={navigate}
                  locate={locate}
                  onCreated={(id) => {
                    navigate('智能体')
                    setCreated(id)
                  }}
                />
              ) : tab === '开发者设置' ? (
                <LazyPanel fallback={<Lines label={t('正在读取调用身份…')} />}>
                  <Developer
                    key={space.id}
                    viewer={user.id}
                    space={space}
                    admin={membership.role !== 'MEMBER'}
                    focus={agent?.id}
                  />
                </LazyPanel>
              ) : tab === '调用记录' ? (
                <LazyPanel fallback={<RecordsLoading />}>
                  <Records
                    key={space.id}
                    target={agent}
                    viewer={user.id}
                    spaceId={space.id}
                    locate={locate}
                  />
                </LazyPanel>
              ) : tab === '空间设置' ? (
                <LazyPanel fallback={<ListLoading label={t('正在读取成员…')} avatar />}>
                  <Members key={space.id} space={space} viewer={user.id} role={membership.role} />
                </LazyPanel>
              ) : (
                <LazyPanel fallback={<Lines label={t('正在读取智能体…')} />}>
                  <Agents
                    key={space.id}
                    navigate={navigate}
                    initialCreated={created}
                    locate={locate}
                    space={space}
                    viewer={user.id}
                    admin={membership.role !== 'MEMBER'}
                  />
                </LazyPanel>
              )
            ) : (
              <section className="relative isolate flex min-h-[72svh] flex-col items-center justify-center gap-5 overflow-clip py-28 text-center max-xl:[&_.sh-glint]:hidden max-xl:[&_.sh-lines]:hidden">
                <Illustration />
                <h1 className="text-3xl font-bold md:text-4xl">{t('创建第一个空间')}</h1>
                <p className="mb-2 max-w-[23rem] text-sm leading-6 text-muted-foreground">
                  {t('在空间里接入智能体、邀请成员、查看调用记录。')}
                  <br />
                  {t('也可以申请加入公开空间，或接受团队邀请。')}
                </p>
                <div className="flex flex-wrap justify-center gap-3 [&>button]:h-12 [&>button]:px-6">
                  {create}
                  {discovery}
                  <DemoButton />
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  )
  return <Retention value={space?.retentionSeconds ?? null}>{dashboard}</Retention>
}
