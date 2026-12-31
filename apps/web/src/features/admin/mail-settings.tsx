import { useT, type Message } from '@/i18n'
import { useId, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { FormLoading } from '@/components/loading'
import { sameMailAccount, type MailSettings } from '@shunhua/contracts'
import { Mail, Send } from 'lucide-react'
import { ActionDialog } from '@/components/action-dialog'
import { Input } from '@/components/ui/input'
import { SelectField, SelectItem } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { api, client } from '@/lib/api'

const path = 'admin/mail'
const queryKey = ['admin-mail']
type Configuration = { settings: MailSettings | null }
const defaults: MailSettings = {
  host: '',
  port: 465,
  secure: true,
  username: '',
  senderName: 'Shunhua',
  senderEmail: '',
  revision: null,
  hasPassword: false,
}

export function MailPanel({ email }: { email: string }) {
  const t = useT()
  const query = useQuery({ queryKey, queryFn: () => api<Configuration>(path), gcTime: 0 })
  const [notice, show] = useState<Message>()
  const refresh = async (data: Configuration) => {
    client.setQueryData(queryKey, data)
    show(data.settings ? '连接验证通过，配置已生效。' : '已移除邮件配置。')
    await client.invalidateQueries({ queryKey: ['registration'] })
  }
  return (
    <section className="min-w-0 space-y-5 rounded-2xl border p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Mail size={19} />
          {t('邮件服务')}
        </h2>
        {query.data && (
          <span className="rounded-full bg-muted px-3 py-1 text-xs">
            {query.data.settings ? t('已配置') : t('未配置')}
          </span>
        )}
      </div>
      {query.error ? (
        <p role="alert">{query.error.message}</p>
      ) : query.data ? (
        <MailForm
          key={query.data.settings?.revision ?? 'new'}
          saved={query.data.settings}
          email={email}
          refresh={refresh}
          clear={() => show(undefined)}
        />
      ) : (
        <FormLoading label={t('正在读取邮件配置…')} />
      )}
      {notice && <p role="status">{t(notice)}</p>}
    </section>
  )
}

function MailForm({
  saved,
  email,
  refresh,
  clear,
}: {
  saved: MailSettings | null
  email: string
  refresh: (value: Configuration) => Promise<void>
  clear: () => void
}) {
  const t = useT()
  const encryptionId = useId()
  const [draft, setDraft] = useState(saved ?? defaults)
  const reuse = saved?.hasPassword && sameMailAccount(saved, draft)
  const update = useMutation({
    gcTime: 0,
    mutationFn: async ({ form, test }: { form: HTMLFormElement; test: boolean }) => {
      const { host, port, secure, username, senderEmail, senderName, revision } = draft
      const password = (form.elements.namedItem('password') as HTMLInputElement).value
      const body = { host, port, secure, username, senderEmail, senderName, revision, password }
      if (test) {
        await api(path + '/test', 'POST', body)
        return email
      }
      await refresh(await api<Configuration>(path, 'PUT', body))
      return ''
    },
  })
  const busy = update.isPending
  return (
    <>
      <form
        className="space-y-5"
        autoComplete="off"
        onChange={() => {
          clear()
          update.reset()
        }}
        onSubmit={(e) => {
          e.preventDefault()
          const test = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'test'
          if (!busy) update.mutate({ form: e.currentTarget, test })
        }}
      >
        <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2 [&_input]:mt-2">
          <label className="sm:col-span-2">
            {t('SMTP 服务器')}
            <Input
              required
              placeholder="smtp.example.edu"
              maxLength={253}
              value={draft.host}
              onChange={(e) => setDraft({ ...draft, host: e.target.value })}
            />
          </label>
          <div>
            <label htmlFor={encryptionId}>{t('连接加密')}</label>
            <SelectField
              id={encryptionId}
              className="mt-2 h-9 rounded-md"
              disabled={busy}
              value={draft.secure ? 'tls' : 'starttls'}
              onValueChange={(mode) => {
                const secure = mode === 'tls'
                setDraft({
                  ...draft,
                  secure,
                  port: [465, 587].includes(draft.port) ? (secure ? 465 : 587) : draft.port,
                })
              }}
            >
              <SelectItem value="tls">SSL/TLS</SelectItem>
              <SelectItem value="starttls">STARTTLS</SelectItem>
            </SelectField>
          </div>
          <label>
            {t('端口')}
            <Input
              type="number"
              required
              min={1}
              max={65535}
              value={draft.port || ''}
              onChange={(e) => setDraft({ ...draft, port: Number(e.target.value) })}
            />
          </label>
          <label>
            {t('登录账号')}
            <Input
              value={draft.username}
              placeholder={t('通常为完整邮箱')}
              maxLength={254}
              onChange={(e) => setDraft({ ...draft, username: e.target.value })}
            />
          </label>
          <label>
            {t('密码或授权码')}
            <Input
              type="password"
              name="password"
              autoComplete="new-password"
              maxLength={1024}
              required={!!draft.username.trim() && !reuse}
              placeholder={reuse ? t('已保存，留空保持不变') : t('填写服务商提供的凭证')}
            />
          </label>
          <p className="-mt-2 text-xs leading-relaxed text-muted-foreground sm:col-span-2">
            {t(
              '免认证中继可将账号和密码同时留空。更换服务器、端口、加密方式或账号后，需重新输入密码。',
            )}
          </p>
          <label>
            {t('发件邮箱')}
            <Input
              type="email"
              required
              placeholder="noreply@example.edu"
              maxLength={254}
              value={draft.senderEmail}
              onChange={(e) => setDraft({ ...draft, senderEmail: e.target.value })}
            />
          </label>
          <label>
            {t('发件人名称')}
            <Input
              value={draft.senderName}
              placeholder="Shunhua"
              maxLength={80}
              onChange={(e) => setDraft({ ...draft, senderName: e.target.value })}
            />
          </label>
        </fieldset>
        <p className="break-all text-xs leading-relaxed text-muted-foreground">
          {t('测试邮件使用表单中的配置，发往你的邮箱 ')}
          {email}
          {t('。验证并保存后，邀请、邮箱验证和密码重置立即使用新配置。')}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {busy && !update.variables.test ? t('正在验证…') : t('验证并保存')}
          </Button>
          <Button type="submit" value="test" variant="outline" disabled={busy}>
            <Send />
            {busy && update.variables.test ? t('正在发送…') : t('发送测试邮件')}
          </Button>
        </div>
        {update.error && (
          <p role="alert" className="text-destructive">
            {update.error.message}
          </p>
        )}
        {update.data && (
          <p role="status" className="break-all">
            {t('邮件服务器已接受测试邮件，请检查 {{email}} 的收件箱和垃圾邮件。', {
              email: update.data,
            })}
          </p>
        )}
      </form>
      {saved && !busy && (
        <ActionDialog
          trigger={t('移除邮件配置')}
          variant="ghost"
          size="sm"
          title={t('移除邮件配置')}
          detail={t('删除已保存的服务器和授权码，邮件邀请、邮箱验证及找回密码将暂停。')}
          danger
          confirm={t('确认移除')}
          run={async () => {
            await api(path, 'DELETE', { revision: saved.revision })
            await refresh({ settings: null })
          }}
        />
      )}
    </>
  )
}
