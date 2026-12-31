import { locale, useT, type Message } from '@/i18n'
import { useLayoutEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useExpiry } from '@/hooks/use-expiry'
import { Lines } from '@/components/loading'
import { ArrowUpLeft, ChevronDown, History, LocateFixed } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DetailsSummary } from '@/components/ui/details-summary'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { invocationStatuses, type InvocationDetail, type EventKind } from '@shunhua/contracts'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { client } from '@/lib/api'
import { loadDetail } from './load-detail'
import type { InvocationFocus } from '../playground/locator'
import { diagnosis } from './diagnosis'
import { time, outcome } from './format'
import { ProtocolFrame } from '@/components/a2a/display'
import { messages } from './messages'
import { RelatedTimeline } from './related-timeline'
import { CallChange, recentChange } from './changes'

const kinds: Record<EventKind, Message> = {
  message: '消息',
  status: '任务状态',
  artifact: '产物',
  file: '文件',
  error: '错误',
}

function InvocationViews({
  record: r,
  viewer,
  open,
  replay,
}: {
  record: InvocationDetail
  viewer: string
  open: (id: string) => void
  replay: (sequence: number) => void
}) {
  const t = useT()
  const withheld = r.bodyState && r.bodyState !== 'available' ? r.bodyState : null
  const fields = [
    [t('调用 ID'), r.id],
    ['Trace ID', r.traceId],
    ['Span ID', r.spanId],
    ...(r.parentSpanId ? [[t('传入的 Span ID'), r.parentSpanId]] : []),
    ...(r.parentInvocationId ? [[t('上游调用 ID'), r.parentInvocationId]] : []),
    [t('调用方'), r.callerName],
    [t('调用身份'), r.caller],
    [t('目标智能体'), r.targetName],
    ...(r.agentVersion ? [[t('已同步版本'), r.agentVersion]] : []),
    ['Agent ID', r.targetId],
    [t('操作'), r.method],
    [t('客户端协议'), 'A2A 1.0 ' + r.clientBinding],
    [t('上游协议'), r.upstreamVersion && 'A2A ' + r.upstreamVersion + ' ' + r.upstreamBinding],
    [t('调用状态'), t(invocationStatuses[r.status])],
    [t('任务状态'), r.taskState],
    [t('开始时间'), new Date(r.startedAt).toLocaleString(locale())],
    [t('开始投递'), r.forwardedAt && time(new Date(r.forwardedAt))],
    [t('首个有效响应'), r.firstResponseAt && time(new Date(r.firstResponseAt))],
    [
      r.failure === 'INTERRUPTED' ? t('标记失联') : t('结束时间'),
      r.finishedAt && new Date(r.finishedAt).toLocaleString(locale()),
    ],
    ...(r.rpcCode != null ? [[t('RPC 错误码'), String(r.rpcCode)]] : []),
    [t('耗时'), r.durationMs !== null ? r.durationMs + ' ms' : null],
    ...(!withheld ? [[t('事件数'), r.events.length]] : []),
    ...(r.bodyExpiresAt && withheld !== 'restricted'
      ? [[t('正文到期时间'), new Date(r.bodyExpiresAt).toLocaleString(locale())]]
      : []),
    ...(r.failure ? [[t('诊断代码'), r.failure]] : []),
  ]
  const info = (
    <dl className="divide-y">
      {r.snapshot && (
        <div className="py-3">
          <dt className="sr-only">{t('调用时的服务能力')}</dt>
          <dd>
            <details>
              <DetailsSummary>{t('调用时的服务能力')}</DetailsSummary>
              <dl className="mt-3 space-y-2 text-sm">
                {[
                  [t('技能'), r.snapshot.skills.join(' · ') || '—'],
                  [t('输入格式'), r.snapshot.input.join(', ') || '—'],
                  [t('输出格式'), r.snapshot.output.join(', ') || '—'],
                  [t('流式响应'), r.snapshot.streaming ? t('已启用') : t('未启用')],
                  [t('卡片快照 ID'), r.snapshotId],
                ].map(([key, value]) => (
                  <div key={key} className="grid grid-cols-[6rem_1fr] gap-3">
                    <dt className="text-muted-foreground">{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </dd>
        </div>
      )}
      {r.change && !recentChange(r) && (
        <div className="grid grid-cols-[6rem_1fr] gap-3 py-3">
          <dt className="text-muted-foreground">{t('最近变更')}</dt>
          <dd>
            <CallChange call={r} />
          </dd>
        </div>
      )}
      {fields.map(([name, value]) => (
        <div key={name} className="grid grid-cols-[6rem_1fr] gap-3 py-3">
          <dt className="text-muted-foreground">{name}</dt>
          <dd>{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
  const request = r.events[0]?.payload.params as { message?: { messageId?: string } } | undefined
  return (
    <Tabs
      key={withheld ? 'metadata' : 'body'}
      activationMode="manual"
      defaultValue={withheld ? 'info' : 'messages'}
      className="sh-enter min-h-0 flex-1 px-5 pb-5 text-sm [overflow-wrap:anywhere]"
    >
      <TabsList
        aria-label={t('调用详情视图')}
        className="w-full shrink-0 justify-start overflow-x-auto [&>button]:shrink-0 [&>button]:max-sm:px-1 [&>button]:max-sm:text-xs [&>button[aria-selected=true]]:border-b-2 [&>button[aria-selected=true]]:border-b-primary"
      >
        {!withheld && (
          <>
            <TabsTrigger value="messages">{t('消息视图')}</TabsTrigger>
            <TabsTrigger value="protocol">{t('协议视图')}</TabsTrigger>
          </>
        )}
        <TabsTrigger value="info">{t('调用信息')}</TabsTrigger>
        <TabsTrigger value="related">{t('关联调用')}</TabsTrigger>
      </TabsList>
      {!withheld &&
        ['messages', 'protocol'].map((view) => (
          <TabsContent
            key={view}
            value={view}
            className="min-h-0 space-y-5 overflow-y-auto overscroll-contain py-3 pe-1"
          >
            {!r.events.length && (
              <p className="text-muted-foreground">{t('这次调用没有保存通信正文。')}</p>
            )}
            {r.events.map((e) => (
              <article key={e.sequence} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">
                    #{e.sequence} {e.direction === 'request' ? t('请求') : t('响应')}
                  </span>
                  {e.kinds.map((k) => (
                    <span key={k}>{t(kinds[k])}</span>
                  ))}
                  <button
                    type="button"
                    className="ms-auto inline-flex min-h-6 cursor-pointer items-center gap-1 tabular-nums hover:text-link hover:underline"
                    aria-label={t('回放至第 {{frame}} 帧', { frame: e.sequence })}
                    title={t('在拓扑中回放至此帧')}
                    onClick={() => replay(e.sequence)}
                  >
                    <History size={13} />
                    <time dateTime={e.occurredAt}>{time(new Date(e.occurredAt))}</time>
                  </button>
                </div>
                {view === 'messages' ? (
                  messages(r.method, e, request?.message?.messageId)
                ) : (
                  <div className="rounded-lg border bg-muted/50 p-3 text-xs">
                    <ProtocolFrame data={e.payload} />
                  </div>
                )}
              </article>
            ))}
          </TabsContent>
        ))}
      <TabsContent value="info" className="min-h-0 overflow-y-auto">
        {withheld && (
          <p role="status" className="rounded-lg bg-muted px-4 py-3 text-muted-foreground">
            {withheld === 'restricted'
              ? t('仅可查看调用信息。当前身份无权阅读消息、附件和协议正文。')
              : withheld === 'expired'
                ? t('正文已到期。消息、附件、产物和原始报文已不可用。')
                : t('仅保留元数据。可核对调用双方、时间和结果状态。')}
          </p>
        )}
        {info}
      </TabsContent>
      <TabsContent value="related" className="min-h-0 overflow-y-auto overscroll-contain">
        <RelatedTimeline record={r} viewer={viewer} open={open} />
      </TabsContent>
    </Tabs>
  )
}

function RelatedCalls({ record, open }: { record: InvocationDetail; open: (id: string) => void }) {
  const t = useT()
  const { parentInvocationId, childInvocations = [] } = record
  if (!parentInvocationId && !childInvocations.length) return null
  return (
    <nav aria-label={t('关联调用')} className="flex flex-wrap gap-2">
      {parentInvocationId && (
        <Button variant="outline" size="sm" onClick={() => open(parentInvocationId)}>
          <ArrowUpLeft />
          {t('上游调用')}
        </Button>
      )}
      {childInvocations.length > 0 && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              {t('下游调用 · ')}
              {childInvocations.length}
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-80 max-w-[90vw]">
            {childInvocations.map((call, i) => (
              <DropdownMenuItem key={call.id} title={call.id} onSelect={() => open(call.id)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {i + 1}. {call.targetName}
                  </span>
                  <span className="block text-xs tabular-nums text-muted-foreground">
                    {time(new Date(call.startedAt))} · {call.method}
                  </span>
                </span>
                <span
                  className={
                    call.status === 'OK' || call.status === 'RUNNING'
                      ? 'text-xs text-muted-foreground'
                      : 'text-xs text-destructive'
                  }
                >
                  {outcome(call)}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </nav>
  )
}

type Props = {
  spaceId: string
  viewer: string
  id: string
  close: () => void
  locate: (call: InvocationFocus) => void
}
export function useInvocation({ spaceId, viewer, id }: Pick<Props, 'spaceId' | 'viewer' | 'id'>) {
  const query = useQuery({
    queryKey: ['invocation', viewer, spaceId, id],
    queryFn: ({ queryKey, signal }) =>
      loadDetail(
        'spaces/' + spaceId + '/invocations/' + id,
        client.getQueryData<InvocationDetail>(queryKey),
        signal,
      ),
    refetchInterval: ({ state: { data } }) =>
      data?.status === 'RUNNING' || data?.childInvocations?.some((c) => c.status === 'RUNNING')
        ? 3000
        : false,
    gcTime: 0,
  })
  const expired = useExpiry(query.data?.bodyExpiresAt)
  useLayoutEffect(() => {
    if (!expired || query.data?.bodyState !== 'available') return
    const cached = client.getQueryCache().find<InvocationDetail>({
      queryKey: ['invocation', viewer, spaceId, id],
    })
    if (!cached) return
    const row = cached.state.data
    if (
      row?.bodyState === 'available' &&
      row.bodyExpiresAt &&
      Date.parse(row.bodyExpiresAt) <= Date.now()
    )
      cached.setState({ data: { ...row, bodyState: 'expired', events: [] } })
  }, [expired, query.data, viewer, spaceId, id])
  if (expired && query.data?.bodyState === 'available')
    return { ...query, data: { ...query.data, bodyState: 'expired' as const, events: [] } }
  return query
}
export function InvocationSheet({ spaceId, viewer, id, close, locate }: Props) {
  const t = useT()
  const [current, open] = useState(id)
  const query = useInvocation({ spaceId, viewer, id: current })
  const r = query.isError ? undefined : query.data
  const hint = r && diagnosis(r)
  function jump(replay?: InvocationFocus['replay']) {
    if (!r) return
    close()
    locate({ ...r, replay })
  }
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <SheetContent className="w-full sm:max-w-2xl">
        <SheetHeader className="gap-2 px-5 pe-10 [overflow-wrap:anywhere]">
          <SheetTitle className="flex flex-wrap items-center gap-2">
            {t('调用详情')}
            {r && (
              <>
                <Button variant="outline" size="sm" onClick={() => jump()}>
                  <LocateFixed />
                  {t(' 在调用拓扑中定位')}
                </Button>
                <Button variant="outline" size="sm" onClick={() => jump('last')}>
                  <History /> {r.status === 'RUNNING' ? t('回放至最新帧') : t('回放至结果')}
                </Button>
              </>
            )}
          </SheetTitle>
          <SheetDescription className={query.isPending ? 'sr-only' : undefined}>
            {r
              ? r.callerName + ' → ' + r.targetName + ' · ' + r.method + ' · ' + outcome(r)
              : (query.error?.message ?? t('调用消息、协议报文和调用信息'))}
          </SheetDescription>
          {r && recentChange(r) && <CallChange key={r.id} call={r} />}
          {hint && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm leading-relaxed">
              <strong className={r?.failure ? 'me-2 text-destructive' : 'me-2'}>
                {hint.label}
              </strong>
              {hint.detail}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 empty:hidden">
            {r && <RelatedCalls record={r} open={open} />}
            {current !== id && (
              <Button variant="outline" size="sm" className="self-start" onClick={() => open(id)}>
                {t('返回原调用')}
              </Button>
            )}
          </div>
        </SheetHeader>
        {query.isPending && <Lines label={t('正在读取调用详情…')} rows={6} className="px-5" />}
        {r && <InvocationViews key={r.id} record={r} viewer={viewer} open={open} replay={jump} />}
      </SheetContent>
    </Sheet>
  )
}
