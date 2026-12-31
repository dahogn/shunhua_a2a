import { docsUrl, locale, useT } from '@/i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Orbit, Plus, ArrowLeft, ArrowUpRight, RefreshCw, X, CircleCheck } from 'lucide-react'
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip'
import { incompatibleInterfaces, isPlatformMessage, keyStatuses } from '@shunhua/contracts'
import type { AgentSummary, Invocation, ManagedAgent, Space } from '@shunhua/contracts'
import { ActionDialog } from '@/components/action-dialog'
import { Button } from '@/components/ui/button'
import { api, RefreshDelayed } from '@/lib/api'
import { RefreshStatus } from './refresh-status'
import { Tile } from './agent-tile'
import { RoleForms, type CreationMode } from './agent-roles'
import { CatalogFilters, initialFilter, type CatalogFilter } from './catalog-filters'
import { Address } from './access-fields'
import { CardInfo } from './card-info'
import { ChangePreview } from './changes'
import { catalogOptions, useRegistry } from './registry'
import { Loading } from '@/components/ui/skeleton'
import { AgentCards, agentGrid } from './page-loading'
import { ConfigureForms } from './form-settings'
import { ServiceAccess } from './service-access'
import { ServerAuthEditor } from './server-auth/editor'
import { useServerAuth } from './server-auth/use-server-auth'
import { names } from './server-auth/model'

export function Source({
  registry,
  agent,
  sync,
  dialog,
  onCreated,
}: {
  registry: string
  agent?: ManagedAgent
  sync?: boolean
  dialog?: { initial: 'intro' | 'develop'; close: () => void }
  onCreated?: (id: string) => void
}) {
  const t = useT()
  const [creation, setCreation] = useState<CreationMode>(
    agent ? 'Server' : (dialog?.initial ?? 'intro'),
  )
  const client = creation === 'Client'
  const [connector, setConnector] = useState(false)
  const [url, setUrl] = useState(agent?.cardUrl ?? '')
  const path = agent ? registry + '/' + agent.id : registry
  const auth = useServerAuth(path, url, agent)
  const { result, selected, reset: resetAuth, initial: preview } = auth
  function fillExample(host: string) {
    resetAuth()
    setUrl('http://' + host + ':4400/.well-known/agent-card.json')
  }
  const title = sync
    ? t('同步 Agent Card')
    : agent
      ? agent.cardUrl
        ? t('编辑 Server')
        : t('添加 Server')
      : t('接入智能体')
  const introduction = {
    intro: t('智能体可以通过 A2A 直接通信，也可以接入舜华，与团队共享服务。语言和框架不限。'),
    develop: t(
      '沿用项目的语言和框架，按需实现 Server、Client 或两者。可以适配已有功能，也可以用官方 SDK 从零开发。',
    ),
    Server: t('发布后，空间成员默认可以调用服务并查看通信正文。管理员可在「管理」中调整权限。'),
    Client: t('为已实现 A2A Client 的程序配置身份。网关按这个身份检查权限并记录调用。'),
  }
  const serverFields = (
    <div className="space-y-4">
      {!agent && (
        <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <p>{t('网关需能访问卡片和卡片中的业务接口。')}</p>
          <button
            type="button"
            className="min-h-6 shrink-0 text-link hover:underline"
            onClick={() => fillExample('starter')}
          >
            {t('填入私有部署示例')}
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 font-medium">
          Agent Card URL
          <input
            className="field mt-2 font-normal sm:text-sm"
            type="url"
            name="value"
            required
            readOnly={sync || auth.pending}
            maxLength={2048}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://example.com/.well-known/agent-card.json"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value)
              resetAuth()
            }}
          />
        </label>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={!url.trim() || auth.pending || !auth.cardReady}
          onClick={auth.read}
        >
          {preview.isPending ? t('读取中…') : result ? t('重新预览') : t('读取卡片')}
        </Button>
      </div>
      {preview.error && (
        <div role="alert" className="space-y-1">
          <p className="text-destructive">{preview.error.message}</p>
          <a
            href={docsUrl('platform/register/')}
            target="_blank"
            rel="noopener"
            className="text-xs text-link hover:underline"
          >
            {t('排查网关可达性、内网放行与服务认证 ↗')}
          </a>
        </div>
      )}
      <ServerAuthEditor auth={auth} url={url} agent={agent} />
      {!agent && (
        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary"
            type="checkbox"
            name="client"
          />
          <span>
            <span className="font-medium">{t('同时启用 Client 身份')}</span>
            <span className="mt-1 block text-muted-foreground">
              {t('程序还实现了 A2A Client 时，可用同一身份调用其他服务。')}
            </span>
          </span>
        </label>
      )}
      {result && (
        <>
          {result.reason ? (
            <p
              role="alert"
              className="rounded-lg bg-destructive/10 p-3 text-destructive break-words"
            >
              {t('无法接入 · ')}
              {isPlatformMessage(result.reason)
                ? t(result.reason)
                : incompatibleInterfaces(result.interfaces, locale() === 'en')}
            </p>
          ) : (
            <p
              role="status"
              className="rounded-lg bg-teal-50 p-3 text-teal-800 dark:bg-teal-950 dark:text-teal-200"
            >
              {result.extended && t('已读取扩展卡片 · ')}
              {t('已匹配 A2A ')}
              {selected?.protocolVersion}{' '}
              {selected?.protocolBinding === 'JSONRPC' ? 'JSON-RPC' : selected?.protocolBinding} ·{' '}
              {t('{{count}} 项技能', { count: result.card.skills.length })}
              {selected?.protocolVersion.startsWith('0.3') && (
                <span className="mt-1 block">
                  {t('网关转换为 A2A 1.0，可按 ID 查询任务，不支持任务列表。')}
                </span>
              )}
            </p>
          )}
          {result.change && <ChangePreview change={result.change} />}
          <h3 className="font-semibold">{t('智能体信息预览')}</h3>
          <CardInfo card={result.card} preview={result} />
        </>
      )}
    </div>
  )
  return (
    <ActionDialog
      trigger={
        dialog ? undefined : sync ? (
          <>
            <RefreshCw className="max-sm:hidden" />
            {t('同步')}
          </>
        ) : agent ? (
          title
        ) : (
          <>
            <Plus />
            {title}
          </>
        )
      }
      title={title}
      variant={sync ? 'ghost' : agent ? 'outline' : 'default'}
      size={agent ? 'sm' : 'default'}
      wide={!!agent}
      fixedSize={!agent}
      onOpen={() => {
        setUrl(agent?.cardUrl ?? '')
        if (sync && agent?.cardUrl) preview.mutate({ cardUrl: agent.cardUrl })
      }}
      onClose={() => {
        dialog?.close()
        setConnector(false)
        setCreation(agent ? 'Server' : 'intro')
        resetAuth()
      }}
      canConfirm={connector || client || auth.canConfirm}
      detail={
        agent
          ? t('预览只读取卡片。确认后向空间成员发布当前授权下的技能和示例。')
          : introduction[creation]
      }
      footerStart={
        !agent &&
        (creation === 'intro' ? (
          <a
            href={docsUrl('guides/existing-agents/')}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-1 text-link hover:underline"
          >
            {t('接入指南')} <ArrowUpRight aria-hidden className="size-4" />
          </a>
        ) : (
          <Button type="button" variant="ghost" onClick={() => setCreation('intro')}>
            <ArrowLeft aria-hidden />
            {t('返回')}
          </Button>
        ))
      }
      confirm={
        sync
          ? t('确认同步')
          : agent
            ? t('保存并同步')
            : client
              ? t('创建 Client')
              : creation !== 'Server'
                ? null
                : connector
                  ? t('完成并刷新')
                  : t('接入 Server')
      }
      run={async (cardUrl, data) => {
        if (client) {
          const { id } = await api<{ id: string }>(path, 'POST', {
            name: data.get('name'),
            description: data.get('description'),
          })
          onCreated?.(id)
        } else if (!connector) {
          if (!result || result.reason) throw new Error(t('请先预览可接入的卡片'))
          const { revision } = result
          const upstream = auth.credentials()
          if (sync) await api(path + '/sync', 'POST', { revision, upstream })
          else {
            const { id } = await api<{ id: string }>(
              agent ? path + '/server' : path,
              agent ? 'PUT' : 'POST',
              {
                cardUrl,
                revision,
                upstream,
                client: agent ? undefined : data.has('client'),
              },
            )
            if (!agent) onCreated?.(id)
          }
        }
      }}
    >
      {agent ? (
        serverFields
      ) : (
        <RoleForms
          selected={creation}
          onChange={setCreation}
          connector={connector}
          setConnector={setConnector}
          useExample={() => fillExample('127.0.0.1')}
        >
          {serverFields}
        </RoleForms>
      )}
    </ActionDialog>
  )
}

function Management({
  agent,
  registry,
  admin,
  keys,
}: {
  agent: ManagedAgent
  registry: string
  admin: boolean
  keys: () => void
}) {
  const t = useT()
  const path = registry + '/' + agent.id
  const verb = agent.disabled ? t('启用') : t('停用')
  const bearerOnly = agent.authTypes?.length === 1 && agent.authTypes[0] === 'bearer'
  return (
    <div className="divide-y text-sm">
      <p className="pb-3 select-all break-all text-xs text-muted-foreground">ID · {agent.id}</p>
      <section className="space-y-3 py-5">
        <h3 className="font-semibold">Server</h3>
        {agent.cardUrl ? (
          <Address
            label={agent.connector ? t('本机卡片地址') : t('原始 Agent Card URL')}
            value={agent.cardUrl}
            open={!agent.connector}
          />
        ) : (
          <p className="text-muted-foreground">
            {t('添加 Agent Card 后，成员可以在空间内调用此服务。')}
          </p>
        )}
        {agent.connector ? (
          <div className="space-y-1">
            <p role="status">
              Connector · {agent.connector === 'online' ? t('已连接') : t('离线')}
            </p>
            <p className="text-xs leading-5 text-muted-foreground">
              {agent.managed ? (
                <>
                  {t('请在服务所在的机器上运行 ')}
                  <code>shunhua connect</code>
                  {t(' 确认卡片和业务地址。')}
                </>
              ) : (
                t('连接由服务所在机器的负责人管理。')
              )}
            </p>
          </div>
        ) : (
          agent.cardUrl && (
            <p>
              {t('上游认证 ·')}{' '}
              {agent.credentialUrl
                ? bearerOnly
                  ? t('已配置 Bearer 令牌')
                  : agent.authTypes?.map((type) => names[type]).join(' + ') || t('已配置凭证')
                : agent.requiresAuth
                  ? t('需配置上游凭证')
                  : t('匿名访问')}
              {agent.cardAuthenticated && t(' · 受保护的初始卡片')}
              {agent.extendedUrl && t(' · 已同步扩展卡片')}
              {agent.credentialUrl &&
                agent.businessAuthenticated === false &&
                t(' · 业务接口匿名访问')}
            </p>
          )
        )}
        {agent.managed && (
          <div className="flex flex-wrap gap-2">
            {!agent.connector && <Source agent={agent} registry={registry} />}
            {!agent.connector && agent.cardUrl && <Source agent={agent} registry={registry} sync />}
            {agent.syncedAt && <ConfigureForms path={path + '/forms'} />}
            {agent.credentialUrl && (
              <ActionDialog
                trigger={bearerOnly ? t('移除令牌') : t('移除凭证')}
                variant="ghost"
                size="sm"
                danger
                title={bearerOnly ? t('移除上游令牌') : t('移除上游凭证')}
                detail={
                  agent.requiresAuth || agent.cardAuthenticated || agent.extendedUrl
                    ? t('移除后 Server 将从目录撤下，重新配置并同步后恢复。Client 保持原状态。')
                    : t('移除后，所有新调用将以匿名身份访问上游服务。')
                }
                confirm={t('确认移除')}
                run={() => api(path + '/server/auth', 'DELETE')}
              />
            )}
          </div>
        )}
      </section>
      <section className="space-y-3 py-5">
        <h3 className="flex items-center gap-3 font-semibold">
          Client{' '}
          <span className="text-xs font-normal text-muted-foreground">
            {agent.client ? t('已启用') : t('未启用')}
          </span>
        </h3>
        <p className="text-muted-foreground">
          {t('程序实现 A2A Client 后，可用该身份的密钥查询空间目录并通过网关调用服务。')}
        </p>
        {agent.managed && (
          <p>
            {t('密钥状态 · ')}
            {t(keyStatuses[agent.keyStatus ?? 'missing'])}
          </p>
        )}
        <p>
          {t('最近活跃 ·')}{' '}
          {agent.activeAt ? new Date(agent.activeAt).toLocaleString(locale()) : t('暂无记录')}
        </p>
        {agent.managed && (
          <div className="flex flex-wrap gap-2">
            {(agent.client || agent.keyPrefix) && (
              <Button size="sm" variant="outline" onClick={keys}>
                {t('管理密钥')}
                <ArrowUpRight />
              </Button>
            )}
            {agent.client ? (
              <ActionDialog
                trigger={t('停用 Client')}
                title={t('停用 Client')}
                variant="ghost"
                size="sm"
                detail={t(
                  '暂停以该身份发起调用，Server 保持原状态。保留已签发的密钥和原到期时间。',
                )}
                confirm={t('确认停用 Client')}
                run={() => api(path + '/client', 'DELETE')}
              />
            ) : (
              <ActionDialog
                trigger={agent.keyPrefix ? t('启用 Client') : t('添加 Client')}
                title={t('启用 Client')}
                variant="outline"
                size="sm"
                detail={
                  agent.keyPrefix
                    ? t('有效期内的密钥将恢复可用，请确认持有者仍有权限。')
                    : t('启用后，请到开发者设置创建该智能体的调用密钥。')
                }
                confirm={agent.keyPrefix ? t('确认启用 Client') : t('确认添加')}
                run={() => api(path + '/client', 'POST')}
              />
            )}
          </div>
        )}
      </section>
      <section className="space-y-3 py-5">
        <h3 className="font-semibold">{t('状态与权限')}</h3>
        <p className="text-muted-foreground">
          {agent.suspended ? t('管理员已停用') : agent.disabled ? t('已停用') : t('已启用')}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {admin && agent.cardUrl && <ServiceAccess path={path + '/access'} name={agent.name} />}
          {!agent.managed && admin && (
            <ActionDialog
              trigger={t('接管')}
              variant="outline"
              size="sm"
              title={t('接管智能体')}
              detail={t(
                '你将成为负责人。接管会保留原 Client 授权和到期时间，请核对并按需轮换密钥。上游服务继续使用已配置的账号及额度，请核对授权。',
              )}
              confirm={t('确认接管')}
              run={() => api(path + '/takeover', 'POST')}
            />
          )}
          {(admin || !agent.suspended) && (
            <ActionDialog
              trigger={verb}
              variant="ghost"
              size="sm"
              title={agent.disabled ? t('启用智能体') : t('停用智能体')}
              detail={
                agent.disabled
                  ? t('恢复此智能体已配置的能力。')
                  : t('暂停此智能体发起调用，并从本空间的服务目录隐藏。')
              }
              confirm={t('确认{{verb}}', { verb })}
              run={() => api(path, 'PATCH', { disabled: !agent.disabled })}
            />
          )}
          {agent.managed && (
            <ActionDialog
              trigger={<span className="text-destructive">{t('删除')}</span>}
              variant="ghost"
              size="sm"
              danger
              title={t('删除智能体')}
              detail={t('确认永久删除「{{name}}」及其配置和密钥？历史调用记录将保留。', {
                name: agent.name,
              })}
              confirm={t('确认删除')}
              run={() => api(path, 'DELETE')}
            />
          )}
        </div>
      </section>
    </div>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="sh-enter mx-auto flex max-w-sm flex-col items-center gap-5 py-[12svh] text-center text-sm leading-6 text-muted-foreground">
      <Orbit aria-hidden className="size-14 -rotate-12 text-link" strokeWidth={1.3} />
      {children}
    </div>
  )
}

export function Agents({
  viewer,
  space,
  admin,
  navigate,
  locate,
  initialCreated,
}: {
  viewer: string
  space: Space
  admin: boolean
  navigate: (tab: '开发者设置' | '调用记录', agent: AgentSummary) => void
  locate: (call: Invocation) => void
  initialCreated?: string
}) {
  const t = useT()
  const registry = 'spaces/' + space.id + '/registry'
  const management = useRegistry(viewer, space.id, admin)
  const [filter, setFilter] = useState(initialFilter)
  const { input, scope, tag } = filter
  const [q, search] = useState('')
  const [createdId, setCreatedId] = useState(initialCreated)
  function changeFilter(next: CatalogFilter) {
    setCreatedId(undefined)
    setFilter(next)
  }
  function reset() {
    changeFilter(initialFilter)
    search('')
  }
  useEffect(() => {
    const timer = setTimeout(() => search(input.trim()), 250)
    return () => clearTimeout(timer)
  }, [input])
  const path = 'spaces/' + space.id + '/agents'
  // 管理员的注册表已包含全部服务。搜索仍由目录匹配技能 ID 和描述。
  const registryOnly = admin && !q
  const directory = useQuery({
    ...catalogOptions(viewer, space.id, q),
    enabled: !registryOnly,
    // 搜索返回前保留当前列表，避免仍匹配的服务卸载并丢失试用中的对话草稿。
    placeholderData: (previous, query) =>
      query?.queryKey[1] === viewer && query.queryKey[2] === space.id && !query.state.error
        ? previous
        : admin
          ? management.data?.filter((agent) => agent.gatewayCardUrl)
          : undefined,
    refetchInterval: 15000,
  })
  const query = registryOnly ? management : directory
  const byId = new Map<string, AgentSummary | ManagedAgent>()
  const created = createdId
    ? management.data?.find(
        (agent) =>
          agent.id === createdId &&
          agent.managed &&
          !agent.disabled &&
          (agent.gatewayCardUrl || agent.client),
      )
    : undefined
  if (created) byId.set(created.id, created)
  for (const agent of query.data ?? [])
    if (!registryOnly || agent.gatewayCardUrl) byId.set(agent.id, agent)
  // 服务沿用目录搜索。仅管理者可见的条目也能按名称、描述和标签查找。
  for (const agent of management.data ?? []) {
    if (
      !byId.has(agent.id) &&
      q &&
      ![agent.name, agent.description, ...agent.skills, ...agent.tags].some((text) =>
        text.toLowerCase().includes(q.toLowerCase()),
      )
    )
      continue
    byId.set(agent.id, agent)
  }
  const error = [query.error, management.error].find((e) => e && !(e instanceof RefreshDelayed))
  const delayed =
    query.error instanceof RefreshDelayed || management.error instanceof RefreshDelayed
  const empty = !input.trim() && !q && !byId.size && !!query.data && !!management.data && !error
  const entries = [...byId.values()]
  const tagged = tag ? entries.filter((agent) => agent.tags.includes(tag)) : entries
  const groups = {
    全部: tagged,
    可试用: tagged.filter((agent) => agent.gatewayCardUrl && agent.canInvoke !== false),
    我负责: tagged.filter((agent) => 'managed' in agent && agent.managed),
  }
  const visible = groups[scope]
  return (
    <RefreshStatus delayed={delayed && !error}>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-semibold tracking-tight break-all sm:text-3xl xl:text-4xl">
          {space.name}
        </h1>
        <div
          className={
            empty ? 'mt-[10svh] flex w-full flex-col items-center gap-5 text-center' : undefined
          }
        >
          {empty && (
            <>
              <Orbit aria-hidden className="size-14 -rotate-12 text-link" strokeWidth={1.3} />
              <div className="max-w-sm space-y-2">
                <h2 className="text-xl font-semibold">{t('还没有智能体')}</h2>
                <p className="text-sm leading-6 text-muted-foreground">
                  {t(
                    '接入 A2A 服务供成员试用，或为能调用其他服务的程序配置 Client 身份。还没实现 A2A？接入指南里有开发示例。',
                  )}
                </p>
              </div>
            </>
          )}
          <Source
            key="register"
            registry={registry}
            onCreated={(id) => {
              reset()
              setCreatedId(id)
            }}
          />
          {empty && (
            <a
              href={docsUrl('guides/existing-agents/')}
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-1 text-sm text-link hover:underline"
            >
              {t('接入指南')}
              <ArrowUpRight aria-hidden className="size-4" />
            </a>
          )}
        </div>
      </div>
      {!empty && (
        <CatalogFilters
          filter={filter}
          onChange={changeFilter}
          groups={groups}
          entries={entries}
          loading={query.isPending || management.isPending || !!error}
        />
      )}
      {error ? (
        <p role="alert">{error.message}</p>
      ) : query.isPending || management.isPending ? (
        <Loading label={t('正在读取智能体…')}>
          <AgentCards />
        </Loading>
      ) : !visible.length ? (
        !empty && (
          <Empty>
            <p>{t('未找到匹配的智能体')}</p>
            <Button variant="outline" onClick={reset}>
              {tag || scope !== '全部' ? t('清除筛选') : t('清空搜索')}
            </Button>
          </Empty>
        )
      ) : (
        <TooltipProvider delayDuration={250}>
          {created && (
            <div
              role="status"
              className="mb-5 flex flex-wrap items-center gap-2 rounded-xl bg-muted/60 px-4 py-3 text-sm"
            >
              <CircleCheck aria-hidden className="size-4 text-teal-700 dark:text-teal-400" />
              <p className="min-w-36 flex-1 break-all">
                {created.gatewayCardUrl && created.canInvoke !== false
                  ? t('已接入「{{name}}」。选择「在线体验」发送第一条消息。', {
                      name: created.name,
                    })
                  : created.cardUrl
                    ? t('已接入「{{name}}」。', { name: created.name })
                    : t('已创建「{{name}}」的调用身份。请为程序中的 A2A Client 配置密钥。', {
                        name: created.name,
                      })}
              </p>
              {created.client && (
                <Button size="sm" variant="outline" onClick={() => navigate('开发者设置', created)}>
                  {t('配置密钥 ')}
                  <ArrowUpRight />
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('关闭创建提示')}
                onClick={() => setCreatedId(undefined)}
              >
                <X />
              </Button>
            </div>
          )}
          <div className={'sh-enter ' + agentGrid} aria-busy={query.isPlaceholderData}>
            {visible.map((agent) => (
              <Tile
                key={agent.id}
                agent={agent}
                tag={tag}
                onTag={(value) => changeFilter({ ...filter, tag: value })}
                path={path + '/' + agent.id}
                registry={registry}
                locate={locate}
                records={() => navigate('调用记录', agent)}
              >
                {'managed' in agent && (
                  <Management
                    agent={agent}
                    registry={registry}
                    admin={admin}
                    keys={() => navigate('开发者设置', agent)}
                  />
                )}
              </Tile>
            ))}
          </div>
        </TooltipProvider>
      )}
    </RefreshStatus>
  )
}
