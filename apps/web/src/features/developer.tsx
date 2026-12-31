import { docsUrl, locale, useT } from '@/i18n'
import { useQuery } from '@tanstack/react-query'
import {
  keyStatuses,
  type Issued,
  type Space,
  type KeyInfo,
  type ManagedAgent,
} from '@shunhua/contracts'
import { useState, useEffect, useId, useRef } from 'react'
import { Copy, Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ActionDialog } from '@/components/action-dialog'
import { api } from '@/lib/api'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Address, Snippet } from './access-fields'
import { cardCommand, catalogAddress, catalogCommand, sendCommand } from './gateway-commands'
import { useRegistry } from './registry'
import { Loading, Skeleton } from '@/components/ui/skeleton'
import { Lines } from '@/components/loading'

function Secret({ path }: { path: string }) {
  const t = useT()
  const [value, show] = useState('')
  const [notice, notify] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!value && !notice) return
    const timer = setTimeout(
      () => {
        show('')
        notify('')
      },
      value ? 30000 : 3000,
    )
    return () => clearTimeout(timer)
  }, [value, notice])
  async function read(copy: boolean) {
    setBusy(true)
    notify('')
    try {
      const { key } = await api<Issued>(path + '/reveal', 'POST')
      if (copy) {
        try {
          await navigator.clipboard.writeText(key)
          notify(t('已复制'))
        } catch {
          notify(t('请查看后手动复制'))
        }
      } else show(key)
    } catch (error) {
      notify((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        aria-label={value ? t('隐藏密钥') : t('查看密钥')}
        title={value ? t('隐藏密钥') : t('查看密钥')}
        disabled={busy}
        onClick={() => (value ? show('') : read(false))}
      >
        {value ? <EyeOff /> : <Eye />}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t('复制密钥')}
        title={t('复制密钥')}
        disabled={busy}
        onClick={() => read(true)}
      >
        <Copy />
      </Button>
      {value && (
        <code className="order-last w-full select-all break-all rounded-md bg-muted p-2">
          {value}
        </code>
      )}
      {notice && (
        <span role="status" className="order-last w-full">
          {notice}
        </span>
      )}
    </>
  )
}
function KeyActions({
  path,
  issued,
  subject,
  enabled = true,
}: {
  path: string
  issued: boolean
  subject: string
  enabled?: boolean
}) {
  const t = useT()
  const verb = issued ? t('重置', { context: 'key' }) : t('创建')
  const group = useId()
  return (
    <>
      {enabled && (
        <ActionDialog
          trigger={issued ? t('重置密钥') : t('创建密钥')}
          title={issued ? t('重置 API Key') : t('创建 API Key')}
          size="sm"
          variant="outline"
          detail={
            t('{{subject}}。', { subject }) +
            (issued ? t('旧密钥将立即失效。') : '') +
            t('请在到期前重置密钥并更新使用它的程序。')
          }
          confirm={t('确认{{verb}}', { verb })}
          run={(_, data) => {
            const days = data.get('days')
            return api(path, 'POST', { ttlSeconds: days === 'long' ? null : Number(days) * 86400 })
          }}
        >
          <fieldset>
            <legend className="mb-2 font-medium">{t('有效期')}</legend>
            <div className="grid grid-cols-2 gap-2">
              {[7, 30, 90, 'long'].map((days) => (
                <div
                  key={days}
                  className="flex items-center gap-2 rounded-md border ps-3 has-checked:border-primary has-checked:bg-muted"
                >
                  <input
                    id={group + days}
                    type="radio"
                    name="days"
                    value={days}
                    className="size-4 accent-primary"
                    defaultChecked={days === 90}
                    required
                  />
                  <label
                    className="flex min-h-12 flex-1 cursor-pointer items-center"
                    htmlFor={group + days}
                  >
                    {days === 'long' ? t('长期有效') : days + t(' 天')}
                  </label>
                </div>
              ))}
            </div>
          </fieldset>
        </ActionDialog>
      )}
      {issued && (
        <ActionDialog
          trigger={t('撤销')}
          title={t('撤销 API Key')}
          size="sm"
          variant="ghost"
          danger
          detail={subject + t('。撤销后，所有使用此密钥的程序将立即失去访问权限。')}
          confirm={t('确认撤销')}
          run={() => api(path, 'DELETE')}
        />
      )}
    </>
  )
}
function KeyDates({ info }: { info: KeyInfo }) {
  const t = useT()
  const date = (value: string) => new Date(value).toLocaleString(locale())
  if (info.keyRevokedAt)
    return (
      <span className="w-full text-muted-foreground">
        {t('撤销于 ')}
        {date(info.keyRevokedAt)}
      </span>
    )
  if (!info.keyPrefix) return null
  return (
    <div className="flex w-full flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
      {info.keyCreatedAt && (
        <span>
          {t('签发于 ')}
          {date(info.keyCreatedAt)}
        </span>
      )}
      <span>{info.keyExpiresAt ? t('到期时间 ') + date(info.keyExpiresAt) : t('长期有效')}</span>
      <span>
        {t('最后使用 ')}
        {info.keyUsedAt ? date(info.keyUsedAt) : t('暂无记录')}
      </span>
    </div>
  )
}
function Keys({ path, info }: { path: string; info: KeyInfo }) {
  const t = useT()
  const prefix = info.keyPrefix
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs">
      <code className="mr-auto text-muted-foreground">
        {prefix ? prefix + '••••••••' : info.keyRevokedAt ? t('已撤销') : t('未签发密钥')}
      </code>
      {prefix && info.keyStatus && <span>{t(keyStatuses[info.keyStatus])}</span>}
      {prefix && info.keyStatus === 'active' && <Secret path={path} key={prefix} />}
      <KeyActions path={path} issued={!!prefix} subject={t('个人身份')} />
      <KeyDates info={info} />
    </div>
  )
}
function AgentKeys({
  agents,
  spaceId,
  focus,
}: {
  agents: ManagedAgent[]
  spaceId: string
  focus?: string
}) {
  const t = useT()
  const selected = useRef<HTMLTableRowElement>(null)
  const clients = agents.filter((a) => a.managed && (a.client || a.keyPrefix))
  const found = clients.some((a) => a.id === focus)
  useEffect(() => {
    if (found) {
      selected.current?.focus({ preventScroll: true })
      selected.current?.scrollIntoView({ block: 'center', inline: 'nearest' })
    }
  }, [focus, found])
  if (!clients.length)
    return (
      <p className="rounded-md border border-dashed p-4 text-muted-foreground">
        {t(
          '程序已能发起 A2A 调用时，在「接入智能体 → 已支持 A2A → 发起调用 · Client」创建调用身份，或在已有智能体的「管理」中添加 Client，再到这里签发密钥。',
        )}
      </p>
    )
  return (
    <>
      {focus && !found && (
        <p role="status">{t('该身份暂不可管理，请检查 Client 状态和负责人。')}</p>
      )}
      <Table className="max-sm:block">
        <TableHeader className="max-sm:sr-only">
          <TableRow>
            <TableHead>{t('智能体')}</TableHead>
            <TableHead>API Key</TableHead>
            <TableHead>{t('有效期与使用记录')}</TableHead>
            <TableHead className="text-end">{t('操作')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="max-sm:block">
          {clients.map((a) => {
            const path = 'spaces/' + spaceId + '/registry/' + a.id + '/key'
            const current = a.id === focus
            return (
              <TableRow
                key={a.id}
                ref={current ? selected : undefined}
                tabIndex={current ? -1 : undefined}
                data-state={current ? 'selected' : undefined}
                className="outline-offset-[-2px] outline-ring data-[state=selected]:bg-teal-50 dark:data-[state=selected]:bg-teal-950 max-sm:grid max-sm:grid-cols-1 max-sm:py-2"
              >
                <TableCell
                  className="max-w-48 font-medium break-all whitespace-normal max-sm:max-w-full"
                  title={a.id}
                >
                  {a.name}
                  {(!a.client || a.disabled) && (
                    <div className="text-xs text-muted-foreground">
                      {a.disabled ? t('智能体已停用') : t('Client 已停用')}
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex max-w-72 flex-wrap items-center gap-0.5 text-xs whitespace-normal">
                    {a.keyPrefix && (
                      <code className="me-2 text-muted-foreground">{a.keyPrefix}••••••</code>
                    )}
                    <span className="me-auto">{t(keyStatuses[a.keyStatus ?? 'missing'])}</span>
                    {a.client && a.keyPrefix && a.canReveal && (
                      <Secret path={path} key={a.keyPrefix} />
                    )}
                    {a.keyStatus === 'active' && !a.canReveal && (
                      <p className="w-full text-muted-foreground">
                        {t('原密钥仍可调用。重置后可查看新密钥，请同步更新 Client。')}
                      </p>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-xs whitespace-normal text-muted-foreground">
                  <KeyDates info={a} />
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <KeyActions
                      path={path}
                      issued={!!a.keyPrefix}
                      enabled={a.client && !a.disabled}
                      subject={t('智能体「{{name}}」', { name: a.name })}
                    />
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </>
  )
}

export function Developer({
  viewer,
  space,
  admin,
  focus,
}: {
  viewer: string
  space: Space
  admin: boolean
  focus?: string
}) {
  const t = useT()
  const registry = useRegistry(viewer, space.id, admin)
  const url = catalogAddress(space.id)
  const path = `spaces/${space.id}/me/key`
  const key = useQuery({
    queryKey: ['key', viewer, space.id],
    queryFn: () => api<KeyInfo>(path),
    refetchInterval: 15000,
    gcTime: 0,
  })
  return (
    <div className="sh-enter space-y-6 text-sm">
      <h1 className="text-3xl font-semibold tracking-tight [overflow-wrap:anywhere]">
        {space.name}
        {t(' · 开发者设置')}
      </h1>
      <section className="space-y-4 rounded-xl border bg-card p-5 shadow-xs">
        <h2 className="text-base font-semibold">{t('个人 API Key')}</h2>
        <p className="text-muted-foreground">
          {t(
            '此密钥仅可访问当前空间，调用记录在你名下。退出或被移出空间时，密钥立即失效。重新加入后需创建新密钥。',
          )}
        </p>
        {key.isError ? (
          <p role="alert">{key.error.message}</p>
        ) : key.data ? (
          <Keys path={path} info={key.data} />
        ) : (
          <Loading label={t('正在读取个人密钥状态…')} className="flex items-center justify-between">
            <Skeleton className="w-36" />
            <Skeleton className="h-8 w-20 rounded-full" />
          </Loading>
        )}
      </section>
      <section className="space-y-4 rounded-xl border bg-card p-5 shadow-xs">
        <h2 className="text-base font-semibold">{t('智能体 API Key')}</h2>
        <p className="text-muted-foreground">
          {t(
            '在客户端配置智能体密钥后，网关会将调用记录归到该智能体名下。这里只列出你负责的调用身份。',
          )}
        </p>
        {registry.isError ? (
          <p role="alert">{registry.error.message}</p>
        ) : registry.isPending ? (
          <Lines label={t('正在读取调用身份…')} rows={2} className="rounded-md border p-4" />
        ) : (
          <AgentKeys agents={registry.data} spaceId={space.id} focus={focus} />
        )}
      </section>
      <section className="space-y-4 rounded-xl border bg-card p-5 shadow-xs">
        <h2 className="text-base font-semibold">{t('开发者接入指南 · A2A 1.0')}</h2>
        <p className="leading-6">
          {t('根据')}
          <a
            href={docsUrl('platform/identity/')}
            target="_blank"
            rel="noopener"
            className="underline underline-offset-4"
          >
            {t('调用身份')}
          </a>
          {t('选择个人或智能体密钥，存入环境变量 ')}
          <code>SHU_KEY</code>
          {t('。以下命令在 Bash 中运行。')}
        </p>
        <Address label={t('空间目录地址')} value={url} />
        <Snippet label={t('发现智能体 · cURL')} code={catalogCommand(url)} />
        <p className="text-muted-foreground">
          {t('可使用查询参数 ')}
          <code>q</code>
          {t(' 搜索名称、描述、技能和标签。将目标服务的')} <code>gatewayCardUrl</code>
          {t(' 存入环境变量 ')}
          <code>SHU_CARD_URL</code>
          {t('，读取网关卡片。')}
        </p>
        <Snippet label={t('读取空间网关卡片 · cURL')} code={cardCommand} />
        <p className="text-muted-foreground">
          {t('将卡片中的 ')}
          <code className="break-all">supportedInterfaces[0].url</code>
          {t(' 存入环境变量')} <code>SHU_ENDPOINT</code>
          {t('。每次运行都会向服务发送一条新的文本消息，可能产生模型费用。')}
        </p>
        <Snippet label={t('发送消息 · cURL')} code={sendCommand(t('你好'))} />
      </section>
    </div>
  )
}
