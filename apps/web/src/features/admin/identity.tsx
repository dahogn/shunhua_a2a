import { useT } from '@/i18n'
import { useMutation, useQuery } from '@tanstack/react-query'
import { FormLoading, Lines, ListLoading } from '@/components/loading'
import type { Workspace } from '@shunhua/contracts'
import { MailPlus } from 'lucide-react'
import { ActionDialog } from '@/components/action-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, client } from '@/lib/api'
import { useRegistration, type RegistrationPolicy } from '../registration'
import { ImportUsers } from './import-users'
import { MailPanel } from './mail-settings'
import { formatDate } from './logs'

type Invite = { id: string; email: string; expiresAt: string; createdAt: string }
const modes = { OPEN: '开放注册', INVITE: '仅邀请注册', CLOSED: '关闭注册' } as const
const invitations = 'admin/invitations'
const send = (email: string) => api(invitations, 'POST', { email })

function MailNotice() {
  const t = useT()
  return (
    <p className="rounded-xl border bg-muted/40 p-4 text-sm text-muted-foreground">
      {t(
        '请在「安全设置 → 邮件服务」配置 SMTP 服务器和发件人，以使用邮件邀请、验证邮箱和找回密码。',
      )}
    </p>
  )
}

export function Registration() {
  const t = useT()
  const query = useRegistration()
  const policy = query.data
  const list = useQuery({
    queryKey: ['registration-invitations'],
    queryFn: () => api<Invite[]>(invitations),
    gcTime: 0,
  })
  const available = policy?.mail && policy.mode !== 'CLOSED'
  return (
    <>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">{t('注册与邀请')}</h1>
      <div className="space-y-6 text-sm">
        {query.error && <p role="alert">{query.error.message}</p>}
        {query.isPending && <Lines label={t('正在读取注册设置…')} rows={2} />}
        {policy && (
          <div className="space-y-2">
            <p className="font-medium">
              {t(modes[policy.mode])} ·{' '}
              {policy.requireVerified ? t('登录需验证邮箱') : t('登录可跳过邮箱验证')}
            </p>
            <p className="break-words text-muted-foreground">
              {policy.domains.length
                ? t('允许的域名为 ') + policy.domains.join(t('、')) + t('。')
                : ''}
              {t('可在「安全设置」调整注册条件。')}
            </p>
          </div>
        )}
        {policy && !policy.mail && <MailNotice />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t('待注册邀请')}</h2>
          {available && (
            <div className="flex flex-wrap gap-2">
              <ImportUsers invite />
              <ActionDialog
                trigger={
                  <>
                    <MailPlus />
                    {t('邀请注册')}
                  </>
                }
                title={t('邀请注册')}
                field="email"
                detail={t('邀请链接仅供指定邮箱使用，七天内有效。重新邀请会使此前的链接失效。')}
                run={send}
                confirm={t('发送邀请')}
              />
            </div>
          )}
        </div>
        {list.error ? (
          <p role="alert">{list.error.message}</p>
        ) : list.isPending ? (
          <ListLoading label={t('正在读取邀请…')} />
        ) : list.data?.length ? (
          <ul className="sh-enter divide-y rounded-xl border">
            {list.data.map((row) => (
              <InviteRow key={row.id} row={row} canSend={Boolean(available)} />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border px-6 py-12 text-center text-muted-foreground">
            {t('暂无待注册邀请')}
          </p>
        )}
      </div>
    </>
  )
}

function InviteRow({ row, canSend }: { row: Invite; canSend: boolean }) {
  const t = useT()
  const expired = Date.parse(row.expiresAt) <= Date.now()
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0">
        <p className="font-medium break-all">{row.email}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {formatDate(row.createdAt)}
          {t(' 发出 ·')} {expired ? t('已过期') : formatDate(row.expiresAt) + t(' 到期')}
        </p>
      </div>
      <div className="flex gap-2">
        {canSend && (
          <ActionDialog
            variant="outline"
            size="sm"
            trigger={t('重新发送')}
            title={t('重新发送邀请')}
            detail={t('将新链接发至 {{email}}，原邀请链接会失效。', { email: row.email })}
            run={() => send(row.email)}
            confirm={t('发送邀请')}
          />
        )}
        <ActionDialog
          variant="ghost"
          size="sm"
          trigger={t('撤回')}
          title={t('撤回邀请')}
          danger
          detail={t('确认撤回发至 {{email}} 的注册邀请？', { email: row.email })}
          run={() => api(invitations + '/' + row.id, 'DELETE')}
          confirm={t('确认撤回')}
        />
      </div>
    </li>
  )
}

export function Security() {
  const t = useT()
  const query = useRegistration()
  const email = client.getQueryData<Workspace>(['me'])?.user.email ?? ''
  return (
    <>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">{t('安全设置')}</h1>
      {query.error ? (
        <p role="alert">{query.error.message}</p>
      ) : query.data ? (
        <div className="sh-enter grid items-start gap-6 text-sm xl:grid-cols-2">
          <section className="min-w-0 rounded-2xl border p-5 sm:p-6">
            <h2 className="mb-5 text-lg font-semibold">{t('注册与登录')}</h2>
            <PolicyForm policy={query.data} />
          </section>
          <MailPanel email={email} />
        </div>
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          <section className="rounded-2xl border p-5 sm:p-6">
            <FormLoading label={t('正在读取设置…')} />
          </section>
          <section className="rounded-2xl border p-5 sm:p-6">
            <FormLoading label={t('正在读取邮件配置…')} />
          </section>
        </div>
      )}
    </>
  )
}

function PolicyForm({ policy }: { policy: RegistrationPolicy }) {
  const t = useT()
  const verified = client.getQueryData<Workspace>(['me'])?.user.emailVerified
  const save = useMutation({
    mutationFn: (form: FormData) =>
      api<RegistrationPolicy>('admin/registration', 'PATCH', {
        mode: form.get('mode'),
        requireVerified: form.has('verified'),
        domains: String(form.get('domains'))
          .split(/[\s,，、]+/)
          .filter(Boolean),
      }),
    onSuccess: (data) => client.setQueryData(['registration'], data),
  })
  return (
    <form
      key={JSON.stringify([policy.mode, policy.domains, policy.requireVerified])}
      className="max-w-2xl space-y-6 text-sm"
      onChange={() => save.reset()}
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(new FormData(e.currentTarget))
      }}
    >
      {!policy.mail && (
        <p className="text-muted-foreground">
          {t('配置邮件服务后可启用仅邀请注册和登录邮箱验证。')}
        </p>
      )}
      <fieldset className="space-y-3">
        <legend className="mb-3 font-medium">{t('注册方式')}</legend>
        {Object.entries(modes).map(([id, title]) => (
          <label key={id} className="flex items-center gap-2">
            <input
              type="radio"
              name="mode"
              value={id}
              defaultChecked={policy.mode === id}
              required
              disabled={id === 'INVITE' && !policy.mail && policy.mode !== id}
            />
            {t(title)}
          </label>
        ))}
      </fieldset>
      <label className="block font-medium">
        {t('允许注册的邮箱域名')}
        <Input
          className="mt-2"
          name="domains"
          defaultValue={policy.domains.join(', ')}
          placeholder={t('例如 university.edu.cn, lab.edu.cn')}
        />
        <span className="mt-2 block font-normal text-muted-foreground">
          {t('多个域名用逗号分隔，留空允许所有域名。邀请注册同样受此限制。')}
        </span>
      </label>
      <label className="flex items-start gap-2 border-t pt-5">
        <input
          className="mt-1"
          type="checkbox"
          name="verified"
          defaultChecked={policy.requireVerified}
          disabled={!policy.mail && !policy.requireVerified}
        />
        <span>
          {t('登录前必须验证邮箱')}
          <span className="mt-1 block text-muted-foreground">
            {t('对所有账号下次登录生效，含平台管理员。')}
            {!verified && !policy.requireVerified
              ? t('开启前请先在「设置 → 个人资料」验证自己的邮箱。')
              : t('请先确认能收到验证邮件。')}
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={save.isPending}>{t('保存设置')}</Button>
        {save.error && (
          <p role="alert" className="text-destructive">
            {save.error.message}
          </p>
        )}
        {save.isSuccess && <p role="status">{t('设置已保存')}</p>}
      </div>
    </form>
  )
}
