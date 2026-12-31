import { docsUrl, useT } from '@/i18n'
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  CodeXml,
  Info,
  Laptop,
  Network,
  Plug,
  Server,
} from 'lucide-react'
import type { AgentSummary, ManagedAgent } from '@shunhua/contracts'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { List, Trigger } from '@radix-ui/react-tabs'
import { Snippet } from './access-fields'
import { ConnectorDownload } from './connector-download'
import { Starter } from './starter'

const roles = [
  { name: 'Server', label: '提供服务', Icon: Server },
  { name: 'Client', label: '发起调用', Icon: Laptop },
] as const
export type CreationMode = 'intro' | 'develop' | (typeof roles)[number]['name']

function Introduction({ choose }: { choose: (mode: CreationMode) => void }) {
  const t = useT()
  const prefix = useId()
  const choices = [
    {
      id: 'Server',
      title: t('已支持 A2A'),
      text: t('接入已有服务，或为能发起 A2A 请求的程序配置调用身份。'),
      Icon: Plug,
    },
    {
      id: 'develop',
      title: t('尚未支持 A2A'),
      text: t('为现有程序补齐所需能力，或从零开发。查看示例和编程助手提示词。'),
      Icon: CodeXml,
    },
  ] as const
  return (
    <div className="overflow-y-auto px-6 py-2">
      <figure className="rounded-xl bg-muted/50 px-4 py-4 text-center">
        <ol className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center">
          <li>
            <Laptop aria-hidden className="mx-auto mb-2 size-6" />
            <strong className="font-semibold">A2A Client</strong>
            <span className="mt-1 block text-xs text-muted-foreground">{t('发送请求')}</span>
          </li>
          <li aria-hidden>
            <ArrowRight className="size-5 text-muted-foreground" />
          </li>
          <li>
            <Network aria-hidden className="mx-auto mb-2 size-6 text-link" />
            <strong className="font-semibold">{t('舜华网关')}</strong>
            <span className="mt-1 block text-xs text-muted-foreground">
              {t('鉴权、转发和记录')}
            </span>
          </li>
          <li aria-hidden>
            <ArrowRight className="size-5 text-muted-foreground" />
          </li>
          <li>
            <Server aria-hidden className="mx-auto mb-2 size-6" />
            <strong className="font-semibold">A2A Server</strong>
            <span className="mt-1 block text-xs text-muted-foreground">{t('处理请求')}</span>
          </li>
        </ol>
        <figcaption className="mt-3 border-t pt-3 text-xs leading-5 text-muted-foreground">
          <p>{t('在空间目录按技能查找服务，在调用拓扑查看谁调用了谁。')}</p>
          <p>{t('网关可直连 Server，也可通过 Connector 访问只在本机运行的服务。')}</p>
        </figcaption>
      </figure>
      <h3 tabIndex={-1} className="mt-5 mb-3 font-semibold">
        {t('你的程序已经支持所需的 A2A 能力吗？')}
      </h3>
      <div className="space-y-3">
        {choices.map(({ id, title, text, Icon }) => (
          <button
            key={id}
            type="button"
            aria-labelledby={prefix + id}
            aria-describedby={prefix + id + '-description'}
            onClick={() => choose(id)}
            className="group flex w-full items-center gap-4 rounded-xl border p-4 text-left hover:border-link hover:bg-link/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Icon aria-hidden className="size-5 shrink-0 text-link" />
            <span>
              <span id={prefix + id} className="font-semibold">
                {title}
              </span>
              <span
                id={prefix + id + '-description'}
                className="mt-1 block leading-5 text-muted-foreground"
              >
                {text}
              </span>
            </span>
            <ArrowRight
              aria-hidden
              className="ms-auto size-4 shrink-0 text-muted-foreground group-hover:text-link"
            />
          </button>
        ))}
      </div>
    </div>
  )
}

export function RoleForms({
  selected,
  onChange,
  connector,
  setConnector,
  useExample,
  children,
}: {
  selected: CreationMode
  onChange: (mode: CreationMode) => void
  connector: boolean
  setConnector: (local: boolean) => void
  useExample: () => void
  children: ReactNode
}) {
  const t = useT()
  const panel = useRef<HTMLDivElement>(null)
  const step = selected === 'intro' || selected === 'develop' ? selected : 'connect'
  useLayoutEffect(() => {
    const root = panel.current
    if (!root?.closest('dialog')?.open) return
    root.querySelector<HTMLElement>(step === 'connect' ? '[aria-selected=true]' : 'h3')?.focus()
  }, [step])
  return (
    <div ref={panel} className="flex min-h-0 flex-1 flex-col">
      {step === 'intro' && <Introduction choose={onChange} />}
      {step === 'develop' && (
        <Starter
          ready={() => onChange('Server')}
          connect={(local) => {
            if (!local) useExample()
            setConnector(local)
            onChange('Server')
          }}
        />
      )}
      <Tabs
        value={selected}
        onValueChange={(role) => onChange(role as CreationMode)}
        className={step === 'connect' ? 'min-h-0 flex-1 gap-0' : 'hidden'}
      >
        <List aria-label={t('A2A 角色')} className="grid shrink-0 grid-cols-2 border-b px-6">
          {roles.map(({ name, label, Icon }) => (
            <Trigger
              key={name}
              value={name}
              className="relative flex items-center justify-center gap-2 py-3 font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-selected:text-link aria-selected:after:absolute aria-selected:after:inset-x-0 aria-selected:after:bottom-0 aria-selected:after:border-b-2 aria-selected:after:border-current"
            >
              <Icon className="size-4" aria-hidden />
              {t(label)} · {name}
            </Trigger>
          ))}
        </List>
        {roles.map(({ name, label }) => (
          <TabsContent
            key={name}
            value={name}
            forceMount
            tabIndex={-1}
            className="min-h-0 overflow-y-auto overscroll-contain px-6 py-5 data-[state=inactive]:hidden"
          >
            <fieldset disabled={selected !== name} className="min-w-0 space-y-4">
              <legend className="sr-only">{t(label)}</legend>
              {name === 'Client' ? (
                <ClientFields />
              ) : (
                <>
                  <ServerRoute connector={connector} setConnector={setConnector} />
                  {connector && <ConnectorGuide />}
                  <fieldset hidden={connector} disabled={connector} className="min-w-0">
                    <legend className="sr-only">{t('直接接入')}</legend>
                    {children}
                  </fieldset>
                </>
              )}
            </fieldset>
          </TabsContent>
        ))}
      </Tabs>
    </div>
  )
}

export function AgentRoles({ agent }: { agent: AgentSummary | ManagedAgent }) {
  const server = 'cardUrl' in agent ? !!agent.cardUrl : !!agent.gatewayCardUrl
  if (!server && !agent.client) return null
  return (
    <span className="inline-flex gap-1.5">
      {roles.map(({ name, Icon }) =>
        (name === 'Server' ? server : agent.client) ? (
          <span
            key={name}
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground"
          >
            <Icon className="size-3" aria-hidden="true" />
            {name}
          </span>
        ) : null,
      )}
    </span>
  )
}

function ServerRoute({
  connector,
  setConnector,
}: {
  connector: boolean
  setConnector: (local: boolean) => void
}) {
  const t = useT()
  return (
    <fieldset className="flex gap-6">
      <legend className="sr-only">{t('网关如何访问服务')}</legend>
      {([false, true] as const).map((local) => (
        <label key={String(local)} className="flex cursor-pointer items-center gap-2 font-medium">
          <input
            type="radio"
            name="route"
            value={local ? 'connector' : 'direct'}
            checked={connector === local}
            onChange={() => setConnector(local)}
            className="size-4 cursor-pointer accent-link"
          />
          {local ? t('用 Connector 共享本机服务') : t('直接接入')}
        </label>
      ))}
    </fieldset>
  )
}

function ConnectorGuide() {
  const t = useT()
  return (
    <div className="space-y-1.5 leading-5 [&_pre]:py-2">
      <p>
        {t('核对服务所在电脑的系统和处理器，解压后将目录加入 PATH。')}{' '}
        <a
          className="whitespace-nowrap text-link hover:underline"
          href={docsUrl('guides/connector/')}
          target="_blank"
          rel="noopener"
        >
          {t('安装与接入说明')} <ArrowUpRight aria-hidden className="inline size-3.5" />
        </a>
      </p>
      <ConnectorDownload />
      <Snippet
        label={t('登录舜华并选择空间')}
        code={'shunhua login --server ' + window.location.origin}
      />
      <Snippet
        label={t('保持服务运行，将 4400 换成服务端口')}
        code="shunhua connect http://127.0.0.1:4400"
      />
      <p className="text-muted-foreground">
        {t('核对空间和服务后确认。终端显示「服务已上线」后保持连接，刷新目录即可试用。')}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          '首个接口须为 A2A 1.0 JSON-RPC，与卡片共用回环地址和端口。受保护的服务在 Connector 本机配置凭证。',
        )}{' '}
        {t('如果程序还实现了 A2A Client，可用 --client 开启出站代理。')}
      </p>
    </div>
  )
}

function ClientFields() {
  const t = useT()
  return (
    <>
      <p className="leading-5">
        {t('程序需能读取目标卡片、发送 A2A 请求并处理响应。')}{' '}
        <a
          className="whitespace-nowrap text-link hover:underline"
          href={docsUrl('guides/connect-client/')}
          target="_blank"
          rel="noopener"
        >
          {t('Client 接入指南')} <ArrowUpRight aria-hidden className="inline size-3.5" />
        </a>
      </p>
      <label className="block font-medium">
        {t('智能体名称')}
        <input
          name="name"
          className="field mt-2 font-normal"
          required
          maxLength={64}
          pattern=".*\S.*"
          placeholder={t('例如，代码审查助手')}
        />
      </label>
      <label className="block font-medium">
        {t('智能体描述')}
        <span className="font-normal text-muted-foreground">{t('（选填）')}</span>
        <textarea
          className="field mt-2 block resize-y font-normal"
          rows={2}
          name="description"
          maxLength={1024}
          placeholder={t('简要描述该智能体的用途')}
        />
      </label>
      <p className="flex gap-2 rounded-lg bg-muted/60 p-3 leading-5 text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {t(
          '已有 Server？在该智能体的「管理」中添加 Client。启用后，到「开发者设置」签发密钥，供程序访问网关。',
        )}
      </p>
    </>
  )
}
