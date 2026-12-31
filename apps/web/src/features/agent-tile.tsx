import { translate, useT } from '@/i18n'
import { useState, type ReactNode } from 'react'
import { ArrowUpRight, Settings2 } from 'lucide-react'
import {
  mediaType,
  isJson,
  type AgentSummary,
  type Invocation,
  type ManagedAgent,
} from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { Address } from './access-fields'
import { AgentIcon } from './card-info'
import { AgentRoles } from './agent-roles'
import { Details, type AgentTab } from './agent-details'
import { TryAgent } from './try-agent'
import { StatusDot } from './service-status'

function formats(values: string[]) {
  const labels = values.map((value) => {
    const mode = mediaType(value)
    if (isJson(mode)) return 'JSON'
    const [type, subtype] = mode.split('/')
    if (['text', 'image', 'audio', 'video'].includes(type))
      return type[0].toUpperCase() + type.slice(1)
    if (mode === '*/*') return translate('任意')
    if (mode === 'application/octet-stream') return 'File'
    return (subtype || type).toUpperCase()
  })
  return [...new Set(labels)].join(', ') || translate('未声明')
}

type TagFilter = { tag: string; onTag: (tag: string) => void }

function Labels({
  agent,
  open,
  tag,
  onTag,
}: TagFilter & { agent: AgentSummary; open: () => void }) {
  const t = useT()
  const skills = [...new Set(agent.skills)].filter((label) => label && label !== agent.name)
  const tags = agent.tags.filter((label) => label.trim())
  const shown = skills.slice(0, 2)
  const ranked = tag && tags.includes(tag) ? [tag, ...tags.filter((t) => t !== tag)] : tags
  const visible = ranked.slice(0, 3 - shown.length)
  const rest = tags.length - visible.length + skills.length - shown.length
  if (!tags.length && !skills.length) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs">
      {shown.map((name) => (
        <span
          key={name}
          className="max-w-44 truncate rounded-full bg-muted px-2 py-1.5"
          title={name}
        >
          {name}
        </span>
      ))}
      {visible.map((label) => (
        <button
          type="button"
          key={label}
          title={label}
          className="max-w-40 cursor-pointer truncate rounded-full px-1.5 py-1.5 text-link hover:bg-muted aria-pressed:bg-link/10 aria-pressed:underline"
          aria-pressed={tag === label}
          onClick={() => onTag(tag === label ? '' : label)}
        >
          #{label}
        </button>
      ))}
      {rest > 0 && agent.gatewayCardUrl && (
        <button
          type="button"
          className="shrink-0 cursor-pointer rounded px-1 py-1 text-muted-foreground hover:bg-muted"
          onClick={open}
          aria-label={t('查看其余 ') + rest + t(' 项技能和标签')}
        >
          +{rest}
        </button>
      )}
    </div>
  )
}

export function Tile({
  agent,
  tag,
  onTag,
  path,
  registry,
  records,
  locate,
  children,
}: TagFilter & {
  agent: AgentSummary | ManagedAgent
  path: string
  registry: string
  records: () => void
  locate?: (call: Invocation) => void
  children: ReactNode
}) {
  const t = useT()
  const [tab, setTab] = useState<AgentTab>()
  const managed = 'managed' in agent ? agent : undefined
  const overview = () => setTab('概览')
  const url = agent.gatewayCardUrl
  const owner = managed?.managed
    ? t('我负责')
    : agent.unassigned
      ? t('待接管')
      : t('负责人 ') + agent.manager
  const byline = [
    owner,
    agent.provider !== agent.manager && agent.provider,
    agent.version && (/^v/i.test(agent.version) ? agent.version : 'v' + agent.version),
  ]
    .filter(Boolean)
    .join(' · ')
  const placeholder = managed?.disabled
    ? t('智能体已停用')
    : managed?.syncedAt && !url
      ? t('当前身份未获准从目录发现此服务')
      : managed?.cardUrl
        ? managed.requiresAuth && !managed.credentialUrl
          ? t('Server 待认证')
          : t('Server 待同步')
        : managed?.client
          ? t('仅作为调用身份，用于查询目录和调用服务')
          : t('待配置')
  return (
    <article className="row-span-4 grid min-w-0 grid-cols-1 grid-rows-[auto_1fr_auto_auto] gap-4 rounded-[1.5rem] border bg-card p-5 text-sm transition-colors hover:border-muted-foreground/45 supports-[grid-template-rows:subgrid]:grid-rows-subgrid xl:p-6">
      <header className="@container flex min-w-0 items-center gap-2.5">
        <AgentIcon name={agent.name} url={agent.iconUrl} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-0.5">
            <h2 className="min-w-0 text-lg font-semibold tracking-tight">
              <button
                type="button"
                className="block max-w-full cursor-pointer truncate hover:underline"
                title={agent.name}
                onClick={overview}
              >
                {agent.name}
              </button>
            </h2>
            <StatusDot
              health={agent.health}
              disabled={managed?.disabled}
              open={() => setTab('运行状态')}
            />
          </div>
          <p className="mt-1 truncate text-xs text-muted-foreground" title={byline}>
            {owner}
            <span className="@max-[18rem]:hidden">{byline.slice(owner.length)}</span>
          </p>
        </div>
        <div className="shrink-0 @max-[23rem]:[&>span]:flex-col @max-[17rem]:[&_svg]:hidden">
          <AgentRoles agent={agent} />
        </div>
      </header>
      <div className="flex min-w-0 flex-col gap-2.5">
        {agent.description && (
          <p className="line-clamp-2 leading-5.5 text-muted-foreground [overflow-wrap:anywhere] [line-clamp:2]">
            {agent.description}
          </p>
        )}
        <div className="mt-auto min-w-0 pt-1">
          <Labels agent={agent} open={overview} tag={tag} onTag={onTag} />
        </div>
      </div>
      {url ? (
        <div className="@container -my-2 flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground">
          <Address label={t('空间网关卡片地址')} value={url} compact />
          {agent.version && (
            <p className="truncate @max-[18rem]:hidden">
              {formats(agent.defaultInputModes)} → {formats(agent.defaultOutputModes)}
            </p>
          )}
        </div>
      ) : (
        <p className="self-end rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
          {placeholder}
        </p>
      )}
      <footer className="@container flex flex-wrap items-center gap-2 border-t pt-4">
        <Button size="sm" className="-ms-2 me-auto" variant="ghost" onClick={overview}>
          {t('详情')}
          <ArrowUpRight />
        </Button>
        {managed && (
          <Button size="sm" variant="outline" onClick={() => setTab('管理')}>
            <Settings2 className="@max-[18rem]:hidden" />
            {t('管理')}
          </Button>
        )}
        {url && (
          <TryAgent path={path} name={agent.name} locate={locate} canInvoke={agent.canInvoke} />
        )}
      </footer>
      <Details
        agent={agent}
        path={path}
        source={managed?.managed ? registry + '/' + agent.id + '/card' : undefined}
        records={records}
        tab={tab}
        setTab={setTab}
      >
        {children}
      </Details>
    </article>
  )
}
