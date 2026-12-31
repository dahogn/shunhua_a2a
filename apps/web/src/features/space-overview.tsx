import { dateFormat, docsUrl, locale, useT } from '@/i18n'
import { lazy, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CirclePlay,
  CodeXml,
  Network,
  Plus,
  Users,
} from 'lucide-react'
import type { Invocation, Space, SpaceSummary } from '@shunhua/contracts'
import { invocationStatuses } from '@shunhua/contracts/messages'
import { Button } from '@/components/ui/button'
import { Lines } from '@/components/loading'
import { api, pollSnapshot, RefreshDelayed } from '@/lib/api'
import { RefreshStatus } from './refresh-status'
import { LazyPanel } from './panel-loading'
import { TryAgent } from './try-agent'
import { AgentIcon } from './card-info'
import { Flight } from './overview/illustration'
import type { SpaceTab } from './home'
import type { InvocationFocus } from './playground/locator'

const DemoSpace = lazy(() => import('./demo').then((m) => ({ default: m.DemoSpace })))
const Source = lazy(() => import('./agents').then((m) => ({ default: m.Source })))
const InvocationSheet = lazy(() =>
  import('./records/detail').then((m) => ({ default: m.InvocationSheet })),
)

export function DemoButton() {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <CirclePlay />
        {t('查看示例回放')}
      </Button>
      {open && (
        <LazyPanel fallback={<Lines label={t('正在加载…')} />}>
          <DemoSpace open onOpenChange={setOpen} />
        </LazyPanel>
      )}
    </>
  )
}

type Props = {
  viewer: string
  space: Space
  locate: (call: InvocationFocus) => void
  navigate: (tab: SpaceTab) => void
  onCreated: (id: string) => void
}

export function SpaceOverview({ viewer, space, locate, navigate, onCreated }: Props) {
  const t = useT()
  const path = 'spaces/' + space.id
  const [selected, select] = useState<Invocation>()
  const [creation, setCreation] = useState<'intro' | 'develop'>()
  const query = useQuery({
    queryKey: ['space-summary', viewer, space.id],
    queryFn: pollSnapshot(() => {
      const today = new Date()
      today.setHours(0, 0, 0, 0)
      return api<SpaceSummary>(path + '/summary?from=' + today.toISOString())
    }),
    refetchInterval: 15000,
    gcTime: 0,
  })
  const delayed = query.error instanceof RefreshDelayed
  const data = query.isError && !delayed ? undefined : query.data
  const empty = data?.published === 0
  const start = data?.recent.length === 0
  const connect = (
    <Button onClick={() => setCreation('intro')}>
      <Plus />
      {t('接入智能体')}
    </Button>
  )
  return (
    <div className="@container space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight break-all sm:text-3xl xl:text-4xl">
          {space.name}
        </h1>
        {data && !empty && connect}
      </div>
      {query.isPending && <Lines label={t('正在读取空间概览…')} className="py-8" />}
      {query.error && !delayed && (
        <div role="alert">
          {query.error.message}{' '}
          <Button variant="outline" onClick={() => query.refetch()}>
            {t('重试')}
          </Button>
        </div>
      )}
      {data && (
        <RefreshStatus delayed={delayed}>
          {empty ? (
            <section className="relative isolate overflow-hidden rounded-3xl bg-link/[0.055] p-6 @2xl:p-10 dark:bg-link/10">
              <div
                aria-hidden
                className="absolute inset-y-0 right-0 hidden w-1/3 @2xl:grid @2xl:place-items-center dark:[&_path[stroke]]:stroke-current"
              >
                <Flight className="absolute w-10/12 max-w-64" />
              </div>
              <div className="@2xl:w-2/3">
                <h2 className="text-xl font-semibold tracking-tight @2xl:text-2xl">
                  {t('和团队分享第一个智能体')}
                </h2>
                <p className="mt-3 max-w-md text-sm leading-6 text-muted-foreground">
                  {t(
                    '用任意语言实现 A2A 接口，就能把智能体分享给团队。网关可直接访问时提交卡片，服务只在本机运行时用 Connector 共享。',
                  )}
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  {connect}
                  <DemoButton />
                </div>
              </div>
            </section>
          ) : null}
          {(!start || !empty) && <Metrics data={data} />}
          {(!empty || !start) && (
            <div className="grid gap-8 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] @4xl:gap-10">
              {!empty && (
                <section className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-semibold">
                      {start ? t('发起第一次调用') : t('空间服务')}
                    </h2>
                    <Button variant="ghost" size="sm" onClick={() => navigate('智能体')}>
                      {t('全部智能体')}
                      <ArrowRight />
                    </Button>
                  </div>
                  {start && (
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      {t('选择获准调用的服务，使用登录身份发送消息。获授权成员可查看调用内容。')}
                    </p>
                  )}
                  <ul className="mt-2 divide-y">
                    {data.services.map((service) => (
                      <li key={service.id} className="flex items-center gap-3 py-4">
                        <AgentIcon name={service.name} />
                        <div className="min-w-0 flex-1">
                          <h3 className="truncate text-sm font-medium" title={service.name}>
                            {service.name}
                          </h3>
                          <p
                            className="mt-1 truncate text-xs text-muted-foreground"
                            title={service.description}
                          >
                            {service.description}
                          </p>
                        </div>
                        <TryAgent
                          path={path + '/agents/' + service.id}
                          name={service.name}
                          canInvoke={service.canInvoke}
                          locate={locate}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {start ? (
                <section className="rounded-2xl bg-muted/50 p-6">
                  <h2 className="text-lg font-semibold">{t('从代码调用')}</h2>
                  <p className="mt-2 mb-4 text-sm leading-6 text-muted-foreground">
                    {t(
                      '用 A2A Client 读取目标的网关卡片并发送请求。个人调试时，可在开发者设置中创建个人密钥。',
                    )}
                  </p>
                  <Button variant="outline" onClick={() => navigate('开发者设置')}>
                    <CodeXml />
                    {t('获取密钥和示例')}
                  </Button>
                </section>
              ) : (
                <section className={empty ? 'col-span-full' : 'min-w-0'}>
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold">{t('最近调用')}</h2>
                    <Button variant="ghost" size="sm" onClick={() => navigate('调用记录')}>
                      {t('全部记录')}
                      <ArrowRight />
                    </Button>
                  </div>
                  <Recent calls={data.recent} select={select} />
                </section>
              )}
            </div>
          )}
          <Shortcuts
            empty={empty}
            start={start}
            navigate={navigate}
            develop={() => setCreation('develop')}
          />
          {creation && (
            <LazyPanel fallback={<Lines label={t('正在加载…')} />}>
              <Source
                registry={path + '/registry'}
                dialog={{ initial: creation, close: () => setCreation(undefined) }}
                onCreated={onCreated}
              />
            </LazyPanel>
          )}
          {selected && (
            <LazyPanel fallback={<Lines label={t('正在读取调用详情…')} />}>
              <InvocationSheet
                viewer={viewer}
                spaceId={space.id}
                id={selected.id}
                close={() => select(undefined)}
                locate={locate}
              />
            </LazyPanel>
          )}
        </RefreshStatus>
      )}
    </div>
  )
}

function Metrics({ data }: { data: SpaceSummary }) {
  const t = useT()
  return (
    <dl className="grid grid-cols-2 gap-y-5 rounded-2xl border py-5 @lg:grid-cols-4">
      {(
        [
          ['已发布服务', data.published],
          ['空间成员', data.members],
          ['今日调用', data.calls],
          ['今日异常', data.errors],
        ] as const
      ).map(([label, value]) => (
        <div key={label} className="px-5 even:border-l @lg:not-first:border-l @xl:px-7">
          <dt className="text-sm text-muted-foreground">{t(label)}</dt>
          <dd
            className={
              'mt-1 text-2xl font-semibold tabular-nums ' +
              (label === '今日异常' && value ? 'text-destructive' : '')
            }
          >
            {value.toLocaleString(locale())}
          </dd>
        </div>
      ))}
    </dl>
  )
}

const when = dateFormat({
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
function Recent({ calls, select }: { calls: Invocation[]; select: (call: Invocation) => void }) {
  const t = useT()
  return (
    <ul className="mt-2 divide-y text-sm">
      {calls.map((call) => (
        <li key={call.id}>
          <button
            className="flex w-full cursor-pointer items-center gap-3 rounded-lg py-3 text-left hover:bg-muted/60"
            onClick={() => select(call)}
            aria-haspopup="dialog"
          >
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate">{call.callerName}</span>
                <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{call.targetName}</span>
              </span>
              <span className="mt-1 block truncate text-xs text-muted-foreground">
                {call.method}
                {call.durationMs !== null && ' · ' + call.durationMs + ' ms'}
              </span>
            </span>
            <span className="text-right text-xs">
              <span
                className={
                  call.status === 'OK'
                    ? 'text-teal-700 dark:text-teal-400'
                    : call.status === 'RUNNING'
                      ? 'text-link'
                      : 'text-destructive'
                }
              >
                {t(invocationStatuses[call.status])}
              </span>
              <time
                dateTime={call.startedAt}
                className="mt-1 block tabular-nums text-muted-foreground"
              >
                {when(new Date(call.startedAt))}
              </time>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Shortcuts({
  empty,
  start,
  navigate,
  develop,
}: {
  empty: boolean
  start: boolean
  navigate: Props['navigate']
  develop: () => void
}) {
  const t = useT()
  const actions = [
    empty
      ? {
          Icon: BookOpen,
          title: t('开发或适配 A2A'),
          detail: t('查看示例和编程助手提示词'),
          run: develop,
        }
      : {
          Icon: Network,
          title: t('查看通信关系'),
          detail: t('在拓扑中对话或排查异常'),
          tab: '调用拓扑',
        },
    !empty && start
      ? {
          Icon: BookOpen,
          title: t('查看调用教程'),
          detail: t('了解怎么发送和验证请求'),
          href: docsUrl('quickstart/'),
        }
      : {
          Icon: CodeXml,
          title: t('管理调用身份'),
          detail: t('查看个人和智能体密钥'),
          tab: '开发者设置',
        },
    { Icon: Users, title: t('查看空间成员'), detail: t('核对成员角色和访问范围'), tab: '空间设置' },
  ] satisfies Array<
    { Icon: typeof Users; title: string; detail: string } & (
      { href: string } | { tab: SpaceTab } | { run: () => void }
    )
  >
  return (
    <div className="grid gap-3 border-t pt-6 @2xl:grid-cols-3">
      {actions.map((action) => {
        const content = (
          <>
            <action.Icon className="size-5 text-link" />
            <span>
              {action.title}
              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                {action.detail}
              </span>
            </span>
          </>
        )
        return (
          <Button
            key={action.title}
            asChild
            variant="ghost"
            className="h-auto justify-start gap-3 rounded-xl px-3 py-3 text-left whitespace-normal"
          >
            {'href' in action ? (
              <a href={action.href} target="_blank" rel="noopener">
                {content}
                <ArrowUpRight className="ms-auto text-muted-foreground" />
              </a>
            ) : (
              <button onClick={'run' in action ? action.run : () => navigate(action.tab)}>
                {content}
                <ArrowRight className="ms-auto text-muted-foreground" />
              </button>
            )}
          </Button>
        )
      })}
    </div>
  )
}
