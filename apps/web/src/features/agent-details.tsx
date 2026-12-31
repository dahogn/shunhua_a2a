import { docsUrl, locale, useT } from '@/i18n'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChatLoading, Lines } from '@/components/loading'
import type { AgentDetail, AgentSummary, ManagedAgent } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { DetailsSummary } from '@/components/ui/details-summary'
import { SelectField, SelectItem } from '@/components/ui/select'
import { JsonViewer } from '@/components/json/json-viewer'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, client, pollSnapshot, RefreshDelayed } from '@/lib/api'
import { RefreshStatus } from './refresh-status'
import { ServiceStatus, StatusDot } from './service-status'
import { AgentIcon, CardInfo } from './card-info'
import { ChangeHistory } from './change-history'
import { AgentRoles } from './agent-roles'
import { Address, Snippet } from './access-fields'
import type { Example } from './playground/draft'
import type { EmbeddedChat } from './playground/history'
import { authorizedCurl } from './gateway-commands'
import { SendExamples } from './send-examples'

const Playground = lazy(() => import('./playground'))

function useSnapshot(path: string, enabled = true) {
  return useQuery({
    queryKey: ['agent', path],
    queryFn: pollSnapshot(() => api<AgentDetail>(path)),
    enabled,
    gcTime: 0,
    refetchInterval: 15000,
  })
}

export function Session({
  path,
  embedded,
  code,
  toolbar,
}: {
  path: string
  embedded?: EmbeddedChat
  code?: boolean
  toolbar?: HTMLDivElement | null
}) {
  const t = useT()
  const query = useSnapshot(path)
  const [example, selectExample] = useState<Example>()
  const delayed = query.error instanceof RefreshDelayed
  if ((query.isError && !delayed) || query.data?.canInvoke === false)
    return (
      <div className="m-auto space-y-3 p-5 text-center text-sm">
        <p role="alert">{query.error?.message ?? t('当前身份仅可发现这个服务，尚未获准调用。')}</p>
        {embedded && (
          <Button variant="outline" size="sm" onClick={embedded.onNew}>
            {t('选择其他智能体')}
          </Button>
        )}
      </div>
    )
  if (!query.data) return <ChatLoading />
  return (
    <RefreshStatus delayed={delayed} dialog={!embedded}>
      {code && (
        <div className={panel + ' text-sm'}>
          <Access data={query.data} initial={example} />
        </div>
      )}
      <div className={code ? 'hidden' : 'contents'}>
        <Suspense fallback={<ChatLoading />}>
          <Playground
            key={path + '/' + query.data.canReadBody}
            path={path}
            embedded={embedded}
            toolbar={toolbar}
            onExample={embedded ? undefined : selectExample}
            canReadBody={query.data.canReadBody}
            card={query.data.card}
            forms={query.data.forms}
            health={query.data.health}
          />
        </Suspense>
      </div>
    </RefreshStatus>
  )
}

function Access({ data, initial }: { data: AgentDetail; initial?: Example }) {
  const t = useT()
  const endpoint = data.card.supportedInterfaces[0]
  const legacy = data.upstreamVersion.startsWith('0.3')
  const method = legacy ? 'GetTask' : 'ListTasks'
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method,
    params: legacy ? { id: 'TASK_ID' } : {},
  })
  const headers = { 'A2A-Version': endpoint.protocolVersion, 'Content-Type': 'application/json' }
  const [lang, select] = useState('cURL')
  const examples: Record<string, string> = {
    cURL: `${authorizedCurl} -H "A2A-Version: ${endpoint.protocolVersion}" -H "Content-Type: application/json" '${endpoint.url.replaceAll("'", '%27')}' -d '${body}'`,
    Python: `import os
import requests

response = requests.post(
    "${endpoint.url}",
    headers={**${JSON.stringify(headers)}, "Authorization": "Bearer " + os.environ["SHU_KEY"]},
    json=${body},
    allow_redirects=False,
    timeout=30,
)
response.raise_for_status()
print(response.json())`,
    TypeScript: `const response = await fetch("${endpoint.url}", {
  method: "POST",
  redirect: "error",
  headers: {
    ...${JSON.stringify(headers)},
    Authorization: "Bearer " + process.env.SHU_KEY,
  },
  body: JSON.stringify(${body}),
})
console.log(JSON.stringify(await response.json(), null, 2))`,
  }
  return (
    <div className="space-y-5">
      {data.canInvoke === false && (
        <p>{t('当前个人身份仅可发现此服务。调用示例需要使用已获准调用的身份。')}</p>
      )}
      <p className="leading-6 text-muted-foreground">
        {t('在「开发者设置」复制调用方的个人或智能体密钥，存入环境变量')}
        <code> SHU_KEY</code>
        {t('。使用同一身份读取卡片和调用服务。')}
      </p>
      <SendExamples data={data} initial={initial} />
      <p className="leading-6 text-muted-foreground">
        {t(
          '委托给同一空间的其他服务时，使用发起方智能体自己的 Client 密钥。要在调用拓扑中关联上下游，请按',
        )}
        <a
          href={docsUrl('guides/autonomous-agent/')}
          className="text-link hover:underline"
          target="_blank"
          rel="noopener"
        >
          {t('下游调用指南')}
        </a>
        {t('传递本次入站调用的关联标记。')}
      </p>
      {data.gatewayCardUrl && <Address label={t('空间网关卡片地址')} value={data.gatewayCardUrl} />}
      <p>Bearer · A2A {endpoint.protocolVersion}</p>
      {data.card.supportedInterfaces.map((item) => (
        <div key={item.protocolBinding} className="space-y-2">
          <h3 className="font-semibold">
            {item.protocolBinding === 'JSONRPC'
              ? 'JSON-RPC'
              : item.protocolBinding === 'GRPC'
                ? 'gRPC'
                : t('HTTP+JSON（REST）')}
          </h3>
          <Address
            label={
              item.protocolBinding === 'JSONRPC'
                ? t('空间网关服务端点')
                : item.protocolBinding + t(' 服务端点')
            }
            value={item.url}
          />
          {item.tenant && <Address label={t('请求中的 tenant')} value={item.tenant} />}
        </div>
      ))}
      <details className="space-y-2">
        <DetailsSummary>{t('查看网关 Agent Card JSON')}</DetailsSummary>
        <JsonViewer value={data.card} />
      </details>
      <section className="space-y-2 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{t('调用示例 · JSON-RPC 查询任务')}</h3>
          <SelectField compact aria-label={t('示例语言')} value={lang} onValueChange={select}>
            {Object.keys(examples).map((l) => (
              <SelectItem key={l} value={l}>
                {l}
              </SelectItem>
            ))}
          </SelectField>
        </div>
        {legacy && (
          <p>
            {t('请将 TASK_ID 替换为当前身份收到的任务 ID。上游 A2A ')}
            {data.upstreamVersion} {t('不支持任务列表。')}
          </p>
        )}
        <Snippet label={lang + ' · ' + method} code={examples[lang]} />
      </section>
    </div>
  )
}

const tabs = ['概览', '接入信息', '运行状态', '变更历史', '管理'] as const
export type AgentTab = (typeof tabs)[number]
const panel =
  'min-h-0 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6 [overflow-wrap:anywhere]'

export function Details({
  agent,
  path,
  source,
  tab,
  setTab,
  records,
  children,
}: {
  agent: AgentSummary | ManagedAgent
  path: string
  source?: string
  tab?: AgentTab
  setTab: (tab?: AgentTab) => void
  records: () => void
  children: ReactNode
}) {
  const t = useT()
  const managed = 'managed' in agent ? agent : undefined
  const published = !!agent.gatewayCardUrl
  const query = useSnapshot(path, !!tab && published)
  // 另一位负责人或其他客户端可能已同步。只拦截比管理列表更旧的详情。
  const data =
    published &&
    !query.isError &&
    query.data &&
    (!managed?.syncedAt || query.data.syncedAt >= managed.syncedAt)
      ? query.data
      : undefined
  const card = data?.card ?? agent
  const health = data?.health ?? agent.health
  const outdated =
    !!tab &&
    !!data &&
    (managed
      ? data.syncedAt !== managed.syncedAt
      : card.name !== agent.name || card.version !== agent.version)
  useEffect(() => {
    if (!outdated) return
    void client.invalidateQueries({
      predicate: ({ queryKey: [kind, , space] }) =>
        (kind === 'catalog' || kind === 'registry') && path.startsWith('spaces/' + space + '/'),
    })
  }, [outdated, path])
  const history = data?.canViewChanges || (managed?.managed && managed.cardUrl)
  const available = (label: AgentTab) =>
    label === '管理' ? !!managed : label === '变更历史' ? !!history : true
  const selected = tab && available(tab) ? tab : '概览'
  const pending = query.isError ? (
    <p role="alert">{query.error.message}</p>
  ) : (
    <Lines label={t('正在读取详情…')} rows={6} />
  )
  const trigger = useRef<HTMLElement | null>(null)
  const inactive = managed?.disabled
    ? t('智能体已停用')
    : managed?.syncedAt && !published
      ? t('当前身份未获准从目录发现此服务')
      : managed?.cardUrl
        ? t('Server 待认证')
        : t('尚未添加 Server')
  return (
    <Sheet
      open={!!tab}
      onOpenChange={(open) => {
        if (!open) setTab(undefined)
      }}
    >
      <SheetContent
        className="w-full gap-0 sm:max-w-3xl"
        onOpenAutoFocus={(e) => {
          trigger.current = document.activeElement as HTMLElement
          e.preventDefault()
          ;(e.currentTarget as HTMLElement)
            .querySelector<HTMLElement>('[role=tab][aria-selected=true]')
            ?.focus()
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          trigger.current?.focus()
        }}
        onEscapeKeyDown={(event) => {
          if (document.querySelector('dialog[open]')) event.preventDefault()
        }}
      >
        <SheetHeader className="flex-row items-center gap-3 px-5 py-5 pe-12 sm:ps-6">
          <AgentIcon name={card.name} url={card.iconUrl} />
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <SheetTitle className="text-xl break-all">{card.name}</SheetTitle>
              <StatusDot
                health={health}
                disabled={managed?.disabled}
                open={() => setTab('运行状态')}
              />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <AgentRoles agent={agent} />
              <SheetDescription className="break-all">
                {t('负责人 · ')}
                {(data ?? agent).unassigned ? t('待接管') : (data ?? agent).manager}
                {card.version && ' · ' + card.version}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>
        <Tabs
          value={selected}
          onValueChange={(v) => setTab(v as AgentTab)}
          className="min-h-0 flex-1 gap-0 text-sm"
        >
          <div className="border-b px-4 pb-4 sm:px-6">
            <TabsList aria-label={t('智能体详情')} className="w-full justify-start overflow-x-auto">
              {tabs.filter(available).map((label) => (
                <TabsTrigger
                  key={label}
                  value={label}
                  className="relative shrink-0 aria-selected:after:absolute aria-selected:after:inset-x-3 aria-selected:after:bottom-0 aria-selected:after:border-b-2 aria-selected:after:border-primary"
                >
                  {t(label)}
                  {label === '变更历史' && health?.card === 'CHANGED' && (
                    <span aria-hidden className="ms-1 size-1.5 rounded-full bg-amber-500" />
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value="概览" className={panel}>
            {data ? (
              <>
                {data.upstreamVersion.startsWith('0.3') && (
                  <p className="mb-4 text-muted-foreground">
                    {t('上游 A2A ')}
                    {data.upstreamVersion}
                    {t(' · 网关适配为 1.0 · 可按 ID 查询任务')}
                  </p>
                )}
                <CardInfo card={data.card} />
              </>
            ) : published ? (
              pending
            ) : (
              <div className="space-y-4">
                {agent.description && <p className="whitespace-pre-wrap">{agent.description}</p>}
                <p className="text-muted-foreground">{inactive}</p>
              </div>
            )}
          </TabsContent>
          <TabsContent value="接入信息" className={panel}>
            {data ? (
              <Access data={data} />
            ) : published ? (
              pending
            ) : (
              <p>
                {inactive}
                {t('，暂无可用网关地址。')}
              </p>
            )}
          </TabsContent>
          {history && (
            <TabsContent value="变更历史" className={panel}>
              <ChangeHistory path={path} />
            </TabsContent>
          )}
          <TabsContent value="运行状态" className={panel}>
            {health ? (
              <ServiceStatus path={path} health={health} managed={managed} records={records} />
            ) : (
              <p>{inactive}</p>
            )}
          </TabsContent>
          {managed && (
            <TabsContent value="管理" className={panel}>
              {children}
              {source && managed.syncedAt && (
                <section className="space-y-3 border-t pt-5">
                  <h3 className="font-semibold">{t('上游接口与卡片')}</h3>
                  <Original source={source} agent={managed} data={data} />
                </section>
              )}
            </TabsContent>
          )}
        </Tabs>
      </SheetContent>
    </Sheet>
  )
}

function Original({
  source,
  agent,
  data,
}: {
  source: string
  agent: ManagedAgent
  data?: AgentDetail
}) {
  const t = useT()
  const query = useQuery({
    queryKey: ['original', source, agent.syncedAt],
    queryFn: () => api<{ card: AgentDetail['card']; endpoint: string; syncedAt: string }>(source),
    gcTime: 0,
  })
  if (query.isError) return <p role="alert">{query.error.message}</p>
  if (query.isPending) return <Lines label={t('正在读取上游快照…')} rows={2} />
  const saved = query.data
  if (saved.syncedAt !== agent.syncedAt) return <p>{t('配置已变更，请刷新。')}</p>
  const gateway = data?.syncedAt === saved.syncedAt ? data.card : undefined
  return (
    <div className="space-y-3">
      <Address label={t('原始服务端点')} value={saved.endpoint} />
      <details>
        <DetailsSummary>
          {gateway ? t('对照原始与网关 Agent Card JSON') : t('查看原始 Agent Card JSON')}
        </DetailsSummary>
        <p className="my-2 text-xs text-muted-foreground">
          {t('上次同步 · ')}
          {new Date(saved.syncedAt).toLocaleString(locale())}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Snippet label={t('原始卡片（同步快照）')} code={JSON.stringify(saved.card, null, 2)} />
          {gateway && <Snippet label={t('网关卡片')} code={JSON.stringify(gateway, null, 2)} />}
        </div>
      </details>
    </div>
  )
}
