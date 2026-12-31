import { locale, translate, useT } from '@/i18n'
import { useMutation } from '@tanstack/react-query'
import * as Tooltip from '@radix-ui/react-tooltip'
import { Activity, ArrowUpRight } from 'lucide-react'
import { diagnostics, type Check, type ManagedAgent, type ServiceHealth } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { api, client } from '@/lib/api'
import { cn } from '@/lib/utils'

const colors = {
  正常: 'bg-emerald-500',
  未知: 'border border-slate-400 bg-background',
  已停用: 'bg-slate-400',
  异常: 'bg-orange-500',
  离线: 'bg-red-500',
}
const time = (value: string) => new Date(value).toLocaleString(locale())
const label = (status: ServiceHealth['status']) =>
  status === '未知'
    ? translate('未检测')
    : status === '离线'
      ? translate('不可用')
      : translate(status)

function result(value: Check) {
  return value === null
    ? translate('未检测')
    : value === 'OK'
      ? translate('可达')
      : translate(diagnostics[value])
}

function summary(health: ServiceHealth | null, disabled: boolean) {
  if (disabled) return translate('智能体已停用')
  if (!health) return translate('尚未发布 Server')
  const { status, rpc, card, lastCall, checkedAt } = health
  if (status === '未知') return translate('尚未进行可用性检测')
  if (status === '正常') return translate('服务正常，最近检测于 ') + time(checkedAt!)
  if (status === '离线') return translate('无法连接上游服务')
  if (card && card !== 'OK') return 'Agent Card · ' + result(card)
  if (rpc && rpc !== 'OK') return translate('服务接口 · ') + result(rpc)
  return lastCall?.failure
    ? translate('最近调用 · ') + translate(diagnostics[lastCall.failure])
    : label(status)
}

export function HealthLabel({ health }: { health: ServiceHealth }) {
  return (
    <span
      title={summary(health, false)}
      className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
    >
      <span className={cn('size-2 rounded-full', colors[health.status])} />
      {label(health.status)}
    </span>
  )
}

export function StatusDot({
  health,
  disabled = false,
  open,
}: {
  health: ServiceHealth | null
  disabled?: boolean
  open: () => void
}) {
  const t = useT()
  const status = disabled ? '已停用' : (health?.status ?? '未知')
  const hint = summary(health, disabled)
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          aria-label={t('运行状态 · ') + label(status)}
          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-muted"
          onClick={open}
        >
          <span className={cn('size-2.5 rounded-full', colors[status])} />
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={4}
          className="z-50 max-w-64 rounded-md bg-foreground px-3 py-2 text-xs text-background shadow-md"
        >
          {hint}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

export function ServiceStatus({
  health,
  managed,
  path,
  records,
}: {
  health: ServiceHealth
  managed?: ManagedAgent
  path: string
  records: () => void
}) {
  const t = useT()
  const { status, checkedAt, card, rpc, lastCall } = health
  const check = useMutation({
    mutationFn: () => api(path + '/check', 'POST'),
    onSuccess: () =>
      client.invalidateQueries({
        predicate: (q) => ['registry', 'agent', 'catalog'].includes(String(q.queryKey[0])),
      }),
  })
  return (
    <section className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto space-y-1">
          <h3 className="flex items-center gap-2 font-semibold" role="status">
            <span className={cn('size-2.5 rounded-full', colors[status])} />
            {t('综合状态 · ')}
            {label(status)}
          </h3>
          <p className="text-xs text-muted-foreground">
            {checkedAt ? t('最近检测于 ') + time(checkedAt) : t('等待首次检测')}
          </p>
        </div>
        {status !== '已停用' && (
          <Button
            size="sm"
            variant="outline"
            disabled={check.isPending}
            onClick={() => check.mutate()}
          >
            <Activity />
            {check.isPending ? t('检测中…') : t('检测')}
          </Button>
        )}
      </div>
      {check.error && <p role="alert">{check.error.message}</p>}
      <div className="divide-y rounded-lg border px-4 leading-6 [&>p]:py-3">
        <p>Agent Card · {result(card)}</p>
        <p>
          {t('服务接口 · ')}
          {result(rpc)}
        </p>
        {managed?.authTypes?.includes('oauth2') && (
          <p>
            {t('OAuth 令牌 · ')}
            {managed.tokenExpiresAt
              ? t('到期时间 {{time}}', { time: time(managed.tokenExpiresAt) })
              : t('暂无有效期记录')}
          </p>
        )}
        {managed?.certificateExpiresAt && (
          <p
            className={
              Date.parse(managed.certificateExpiresAt) < Date.now() ? 'text-destructive' : undefined
            }
          >
            {t('客户端证书 · ')}
            {t('到期时间 {{time}}', { time: time(managed.certificateExpiresAt) })}
          </p>
        )}
        <p>
          {t('本空间最近调用 ·')}{' '}
          {lastCall
            ? time(lastCall.at) +
              ' · ' +
              (lastCall.failure ? t(diagnostics[lastCall.failure]) : t('成功'))
            : t('暂无记录')}
        </p>
        {managed?.lastSuccessAt && (
          <p>
            {t('最近成功调用 · ')}
            {time(managed.lastSuccessAt)}
          </p>
        )}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        {t(
          '检测只读取卡片并检查接口可达性。最近 15 分钟内的调用故障会影响综合状态，认证和协议以实际调用为准。',
        )}
      </p>
      <Button size="sm" variant="outline" onClick={records}>
        {t('查看调用记录')}
        <ArrowUpRight />
      </Button>
    </section>
  )
}
