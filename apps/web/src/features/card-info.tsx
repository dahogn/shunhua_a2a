import { translate, useT } from '@/i18n'
import { useState, type ReactNode } from 'react'
import { Aperture, Asterisk, ExternalLink, Orbit, Origami, Waves, Flower } from 'lucide-react'
import type { AgentPreview } from '@shunhua/contracts'
import { DetailsSummary } from '@/components/ui/details-summary'
import { nameHash } from '@/lib/utils'
import { fromScheme } from './server-auth/model'

type Card = AgentPreview['card']
type Security = Pick<Card, 'security' | 'securityRequirements'>

const marks = [
  [Origami, 'bg-blue-100 text-blue-700'],
  [Orbit, 'bg-emerald-100 text-emerald-800'],
  [Asterisk, 'bg-orange-100 text-orange-700'],
  [Waves, 'bg-pink-100 text-pink-700'],
  [Aperture, 'bg-violet-100 text-violet-700'],
  [Flower, 'bg-yellow-100 text-yellow-800'],
] as const

export function AgentIcon({ url, name, small }: { url?: string; name: string; small?: boolean }) {
  const t = useT()
  const [failed, setFailed] = useState<string>()
  const [Mark, colors] = marks[nameHash(name) % marks.length]
  return url && failed !== url ? (
    <img
      alt={name + t(' 头像')}
      src={url}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(url)}
      className={
        'shrink-0 border bg-background object-contain ' +
        (small ? 'size-6 rounded-lg' : 'size-10 rounded-xl')
      }
    />
  ) : (
    <Mark
      aria-hidden
      className={
        (small ? 'size-6 shrink-0 rounded-lg p-1 ' : 'size-11 shrink-0 rounded-2xl p-2.5 ') + colors
      }
    />
  )
}

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-4"
    >
      {children} <ExternalLink className="inline size-3" />
    </a>
  )
}

function authentication({ security, securityRequirements }: Security, preview?: AgentPreview) {
  const legacy =
    preview &&
    preview.selectedIndex !== null &&
    preview.interfaces[preview.selectedIndex].protocolVersion.startsWith('0.3')
  const modern = securityRequirements?.map((r) => r.schemes)
  const options = (legacy ? (security ?? modern) : (modern ?? security)) ?? []
  const names = options.map(
    (option) =>
      Object.entries(option)
        .map(([name, scopes]) => {
          const list = Array.isArray(scopes) ? scopes : scopes.list
          return list?.length ? name + ' (' + list.join(', ') + ')' : name
        })
        .join(' + ') || translate('匿名'),
  )
  if (options.length && options.every((option) => Object.keys(option).length))
    return translate('必需 · ') + names.join(translate(' 或 '))
  if (names.length > 1) return translate('可选 · ') + names.join(translate(' 或 '))
  return preview && Object.values(preview.schemes).some((s) => s.bearer)
    ? translate('可选 Bearer · 允许匿名')
    : translate('允许匿名')
}

function SchemeList({ preview }: { preview: AgentPreview }) {
  const t = useT()
  return Object.entries(preview.schemes).map(([name, info]) => {
    const labels: Record<string, string> = {
      http: info.bearer ? 'HTTP Bearer' : 'HTTP ' + (info.scheme ?? ''),
      apiKey: ['API Key', info.location ?? info.in, info.name].filter(Boolean).join(' · '),
      oauth2: info.clientCredentials ? 'OAuth 2.0 · Client Credentials' : 'OAuth 2.0',
      openIdConnect: 'OpenID Connect',
      mutualTLS: t('双向 TLS'),
    }
    const type = Object.hasOwn(labels, info.type) ? labels[info.type] : info.type
    return (
      <div key={name} className="space-y-1">
        <p className="font-medium">
          {name} · {type}
          {!fromScheme(info) && t(' · 网关暂不支持')}
        </p>
        {info.description && <p className="text-muted-foreground">{info.description}</p>}
      </div>
    )
  })
}

const modes = (values: string[]) => values.join(translate('、')) || translate('未声明')

export function Skills({
  card,
  preview,
  renderExample,
}: {
  card: Card
  preview?: AgentPreview
  renderExample?: (skillId: string, text: string) => ReactNode
}) {
  const t = useT()
  return (
    <section className="space-y-4">
      <h3 className="font-semibold">
        {t('技能 (')}
        {card.skills.length})
      </h3>
      {card.skills.map((skill) => (
        <div className="space-y-2 border-l-2 border-teal-600 pl-3" key={skill.id}>
          <p className="font-medium">
            {skill.name} <code className="text-xs text-muted-foreground">{skill.id}</code>
          </p>
          <p className="whitespace-pre-wrap text-muted-foreground">{skill.description}</p>
          {skill.tags.length > 0 && (
            <p className="text-xs text-teal-700 dark:text-teal-300">{skill.tags.join(' · ')}</p>
          )}
          {(skill.inputModes || skill.outputModes) && (
            <p className="text-xs">
              {t('输入 ')}
              {modes(skill.inputModes ?? card.defaultInputModes)}
              {t(' · 输出')} {modes(skill.outputModes ?? card.defaultOutputModes)}
            </p>
          )}
          {preview && (skill.securityRequirements || skill.security) && (
            <p>
              {t('技能认证 · ')}
              {authentication(skill, preview)}
              {preview.verified &&
                (preview.restrictedSkills?.includes(skill.id) ? (
                  <span className="block text-xs text-amber-700 dark:text-amber-400">
                    {t('当前配置未满足此技能的认证要求。')}
                  </span>
                ) : (
                  <span className="block text-xs text-teal-700 dark:text-teal-300">
                    {t('当前配置符合此技能声明的认证要求。')}
                  </span>
                ))}
            </p>
          )}
          {!!skill.examples?.length && (
            <div className="space-y-1 rounded-lg bg-muted/60 p-3">
              <p className="text-xs font-medium text-muted-foreground">{t('示例')}</p>
              <ul className="list-disc space-y-1 pl-4">
                {skill.examples.map((example, i) => (
                  <li key={i} className="whitespace-pre-wrap">
                    {renderExample?.(skill.id, example) ?? example}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ))}
    </section>
  )
}

export function CardInfo({ card, preview }: { card: Card; preview?: AgentPreview }) {
  const t = useT()
  const capabilities = [
    card.capabilities.streaming && t('流式响应'),
    card.capabilities.pushNotifications && t('推送通知'),
    (card.capabilities.extendedAgentCard || card.supportsAuthenticatedExtendedCard) &&
      t('扩展卡片'),
  ].filter(Boolean)
  return (
    <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
      {preview && (
        <div className="flex items-center gap-3">
          <AgentIcon name={card.name} url={card.iconUrl} />
          <div>
            <h3 className="text-base font-semibold">{card.name}</h3>
            <p className="text-xs text-muted-foreground">
              {t('版本 ')}
              {card.version}
            </p>
          </div>
        </div>
      )}
      <p className="whitespace-pre-wrap leading-6 text-muted-foreground">{card.description}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 rounded-lg bg-muted/60 p-4 [&_dt]:text-muted-foreground">
        {card.provider && (
          <>
            <dt>{t('提供方')}</dt>
            <dd>
              <Link href={card.provider.url}>{card.provider.organization}</Link>
            </dd>
          </>
        )}
        {card.documentationUrl && (
          <>
            <dt>{t('文档')}</dt>
            <dd>
              <Link href={card.documentationUrl}>{t('使用文档')}</Link>
            </dd>
          </>
        )}
        <dt>{t('默认输入')}</dt>
        <dd>{modes(card.defaultInputModes)}</dd>
        <dt>{t('默认输出')}</dt>
        <dd>{modes(card.defaultOutputModes)}</dd>
        <dt>{t('可选能力')}</dt>
        <dd>{capabilities.join(translate('、')) || t('无')}</dd>
        {preview ? (
          <>
            <dt>{t('上游认证')}</dt>
            <dd>{authentication(card, preview)}</dd>
          </>
        ) : (
          <>
            <dt>{t('网关协议')}</dt>
            <dd>
              {card.supportedInterfaces
                .map((i) => i.protocolBinding + ' · ' + i.protocolVersion)
                .join(translate('、'))}
            </dd>
          </>
        )}
      </dl>
      {preview && <SchemeList preview={preview} />}
      {preview?.forms.map((form) => (
        <details key={form.mediaType}>
          <DetailsSummary>
            {t('智能体声明的试用表单 · ')}
            {form.mediaType}
          </DetailsSummary>
          <pre className="mt-2 rounded bg-muted p-3 text-xs whitespace-pre-wrap break-all">
            {JSON.stringify(form.schema, null, 2)}
          </pre>
        </details>
      ))}
      {card.capabilities.extensions?.map((extension, i) => (
        <p key={i}>
          {t('扩展 · ')}
          {extension.uri} {extension.required && t('（必需）')} {extension.description}
        </p>
      ))}
      {preview && (
        <section className="space-y-2">
          <h3 className="font-semibold">{t('上游 A2A 接口')}</h3>
          {card.protocolVersion && (
            <p>
              {t('顶层协议版本 · ')}
              {card.protocolVersion}
            </p>
          )}
          {(preview?.interfaces ?? card.supportedInterfaces).map((item, i) => (
            <div key={i}>
              <p>
                {item.protocolBinding} ·{' '}
                {item.protocolVersion === '未声明' ? t('未声明') : item.protocolVersion}
                {preview?.selectedIndex === i && (
                  <span className="ml-2 rounded bg-primary px-2 py-0.5 text-xs text-primary-foreground">
                    {t('已选中')}
                  </span>
                )}
              </p>
              <p className="font-mono text-xs break-all text-muted-foreground">{item.url}</p>
              {item.tenant && (
                <p>
                  {t('租户 · ')}
                  {item.tenant}
                </p>
              )}
            </div>
          ))}
        </section>
      )}
      <Skills card={card} preview={preview} />
    </div>
  )
}
