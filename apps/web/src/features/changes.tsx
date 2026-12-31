import type { AgentChange, CardDifference, ChangePreview as Comparison } from '@shunhua/contracts'
import { TriangleAlert } from 'lucide-react'
import { dateFormat, translate, useT, type Message } from '@/i18n'

export const changeDate = dateFormat({ dateStyle: 'short', timeStyle: 'medium', hour12: false })

const fields: Record<CardDifference['field'], Message> = {
  version: '声明版本',
  name: '智能体名称',
  description: '智能体描述',
  metadata: '卡片信息',
  input: '输入格式',
  output: '输出格式',
  streaming: '流式响应',
  capabilities: '服务能力',
  endpoint: '服务端点',
  auth: '认证方式',
  skillAdded: '新增技能',
  skillRemoved: '移除技能',
  skillChanged: '修改技能',
  extensions: '协议扩展',
}

export function changeTitle({
  previousVersion,
  version,
  kind,
}: Comparison & { kind?: AgentChange['kind'] }) {
  if (!version) return translate('检测到卡片变更')
  if (kind === 'restored') return translate('卡片恢复一致') + ' · ' + version
  if (!previousVersion) return translate('首次接入') + ' · ' + version
  if (previousVersion === version) return version + ' · ' + translate('版本号未变化')
  return previousVersion + ' → ' + version
}

function Difference({ item }: { item: CardDifference }) {
  const t = useT()
  const { field, before, after } = item
  const skill = item.skill === after ? undefined : item.skill
  const label = t(
    item.skill && field === 'description'
      ? '技能描述'
      : item.skill && field === 'metadata'
        ? '技能标签或示例'
        : fields[field],
  )
  const formats = (field === 'input' || field === 'output') && (before || after)
  const format = (value: string) =>
    field === 'streaming' ? (value === 'true' ? t('已启用') : t('未启用')) : value
  return (
    <li className="flex items-baseline gap-3">
      <span
        className={
          field === 'skillRemoved'
            ? 'text-destructive'
            : field === 'skillAdded'
              ? 'text-teal-700 dark:text-teal-400'
              : 'text-muted-foreground'
        }
      >
        {skill || before || after || field.startsWith('skill')
          ? label
          : t('{{field}}已变更', { field: label })}
      </span>
      <span className="min-w-0 flex-1">
        {skill}
        {skill && (before || after) ? ' · ' : ''}
        {(before || formats) && (
          <span className="text-muted-foreground">{before ? format(before) : t('默认格式')}</span>
        )}
        {(before && after) || formats ? ' → ' : ''}
        {after ? format(after) : formats ? t('默认格式') : null}
      </span>
    </li>
  )
}

function Differences({ change }: { change: Comparison }) {
  const t = useT()
  return (
    <>
      <ul className="space-y-1.5 empty:hidden">
        {change.differences.map(
          (item, i) => item.field !== 'version' && <Difference key={i} item={item} />,
        )}
      </ul>
      {change.risky && (
        <p className="flex items-center gap-1.5 text-xs text-amber-800 dark:text-amber-300">
          <TriangleAlert aria-hidden className="size-3.5" />
          {t('可能影响现有调用')}
        </p>
      )}
    </>
  )
}

export function ChangePreview({ change }: { change: Comparison }) {
  const t = useT()
  return (
    <section className="space-y-2 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
      <h3 className="font-medium">
        {t('与已同步卡片对比')} · {changeTitle(change)}
      </h3>
      <Differences change={change} />
    </section>
  )
}

// 历史回放与单次调用只能显示当时已经发生的同步。
export function ChangeView({
  change,
  at = Infinity,
  snapshotId,
  compact,
}: {
  change: AgentChange
  at?: number
  snapshotId?: string | null
  compact?: boolean
}) {
  const t = useT()
  const { detectedAt, syncedAt, supersededAt } = change
  const status =
    change.kind === 'restored'
      ? t('与已同步卡片一致')
      : syncedAt &&
          (snapshotId === undefined ? Date.parse(syncedAt) <= at : snapshotId === change.id)
        ? t('已同步') + (syncedAt === detectedAt ? '' : ' · ' + changeDate(new Date(syncedAt)))
        : supersededAt && Date.parse(supersededAt) <= at
          ? t('未同步，已有更新')
          : t('待同步')
  return (
    <div className="space-y-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
      {!compact && <h3 className="font-medium">{changeTitle(change)}</h3>}
      <p className="text-xs text-muted-foreground">
        {!compact && (
          <>
            {t('检测时间')} · {changeDate(new Date(detectedAt))} ·{' '}
          </>
        )}
        {status}
      </p>
      <Differences change={change} />
    </div>
  )
}
