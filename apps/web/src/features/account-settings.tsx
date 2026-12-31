import { useT } from '@/i18n'
import { lazy, useLayoutEffect, useRef } from 'react'
import { useMutation } from '@tanstack/react-query'
import { LockKeyhole, SlidersHorizontal, UserRound, X } from 'lucide-react'
import type { PlatformUser, Workspace } from '@shunhua/contracts'
import { LanguageSwitch } from '@/components/language-switch'
import { Lines } from '@/components/loading'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, client } from '@/lib/api'
import { cn } from '@/lib/utils'
import { GeneralSettings } from './account-preferences'
import { LazyPanel } from './panel-loading'

const SignInActivity = lazy(() =>
  import('./sign-in-activity').then((m) => ({ default: m.SignInActivity })),
)

type Account = Pick<Workspace, 'user' | 'memberships'>
const panel =
  'mt-4 min-h-0 overflow-y-auto overscroll-contain px-6 pt-1 pb-6 data-[state=inactive]:hidden'

export function AccountSettings({ user, memberships, close }: Account & { close: () => void }) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      onClose={(event) => {
        if (event.target === event.currentTarget) close()
      }}
      aria-labelledby="account-settings"
      className="m-auto h-[min(90dvh,33.5rem)] w-[min(92vw,35rem)] flex-col overflow-hidden rounded-2xl border bg-popover text-sm text-popover-foreground shadow-xl backdrop:bg-black/45 open:flex"
    >
      <div className="flex shrink-0 items-center justify-between px-6 pt-5 pb-4">
        <h2 id="account-settings" className="text-xl font-semibold">
          {t('设置')}
        </h2>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t('关闭设置')}
          onClick={() => dialog.current?.close()}
        >
          <X />
        </Button>
      </div>
      <Tabs defaultValue="general" className="min-h-0 flex-1 gap-0">
        <TabsList
          aria-label={t('账户设置')}
          className="mx-6 h-10 w-auto shrink-0 max-sm:[&_svg]:hidden"
        >
          <TabsTrigger value="general">
            <SlidersHorizontal />
            {t('通用设置')}
          </TabsTrigger>
          <TabsTrigger value="profile">
            <UserRound />
            {t('个人资料')}
          </TabsTrigger>
          <TabsTrigger value="security">
            <LockKeyhole />
            {t('安全设置')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="general" className={panel}>
          <GeneralSettings user={user} memberships={memberships} />
        </TabsContent>
        <TabsContent value="profile" forceMount className={panel}>
          <ProfileForm user={user} />
        </TabsContent>
        <TabsContent value="security" className={panel}>
          <PasswordForm user={user} compact />
          <LazyPanel fallback={<Lines label={t('正在加载登录设备和记录…')} className="mt-6" />}>
            <SignInActivity viewer={user.id} />
          </LazyPanel>
        </TabsContent>
      </Tabs>
    </dialog>
  )
}

function ProfileForm({ user }: { user: PlatformUser }) {
  const t = useT()
  const verify = useMutation({
    mutationFn: () => api('auth/send-verification-email', 'POST', { email: user.email }),
  })
  const save = useMutation({
    mutationFn: (name: string) => api('auth/update-user', 'POST', { name }, { viewer: user.id }),
    onSuccess: () =>
      client.invalidateQueries({
        predicate: ({ queryKey }) =>
          ['me', 'members', 'users', 'registry', 'catalog', 'agent'].includes(String(queryKey[0])),
      }),
  })
  return (
    <form
      className="space-y-5"
      onInput={() => save.reset()}
      onSubmit={(event) => {
        event.preventDefault()
        const field = event.currentTarget.elements.namedItem('name') as HTMLInputElement
        field.value = field.value.trim()
        save.mutate(field.value)
      }}
    >
      <div>
        <p className="font-medium">{t('登录邮箱')}</p>
        <p className="mt-1.5 break-all text-muted-foreground">{user.email}</p>
        {user.emailVerified ? (
          <p className="mt-1 text-xs text-muted-foreground">{t('已验证')}</p>
        ) : (
          <Button
            variant="link"
            type="button"
            className="px-0"
            disabled={verify.isPending || verify.isSuccess}
            onClick={() => verify.mutate()}
          >
            {verify.isSuccess ? t('验证邮件已发送') : t('验证邮箱')}
          </Button>
        )}
        {verify.error && <p className="text-destructive">{verify.error.message}</p>}
      </div>
      <label className="block font-medium">
        {t('显示名称')}
        <Input
          className="mt-2"
          name="name"
          autoComplete="name"
          defaultValue={user.name}
          required
          maxLength={64}
          pattern=".*\S.*"
          readOnly={save.isPending}
        />
      </label>
      <div className="flex items-center justify-end gap-3">
        {save.error && (
          <p role="alert" className="text-destructive">
            {save.error.message}
          </p>
        )}
        {save.isSuccess && <p role="status">{t('显示名称已更新')}</p>}
        <Button disabled={save.isPending}>{t('保存修改')}</Button>
      </div>
    </form>
  )
}

export function FirstPassword({ user }: { user: PlatformUser }) {
  const t = useT()
  const leave = useMutation({
    mutationFn: () => api('auth/sign-out', 'POST', {}),
    onSuccess: () => location.replace('/login'),
  })
  return (
    <main className="mx-auto grid min-h-svh max-w-md content-center gap-6 px-6 py-12 text-sm">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t('修改初始密码')}</h1>
        <LanguageSwitch />
      </div>
      <p className="break-all text-muted-foreground">
        {user.email}
        {t(' 请设置新密码后进入工作空间。')}
      </p>
      <PasswordForm user={user} />
      <Button variant="outline" onClick={() => leave.mutate()} disabled={leave.isPending}>
        {t('退出登录')}
      </Button>
      {leave.error && (
        <p role="alert" className="text-destructive">
          {leave.error.message}
        </p>
      )}
    </main>
  )
}

function PasswordForm({ user, compact }: { user: PlatformUser; compact?: boolean }) {
  const t = useT()
  const form = useRef<HTMLFormElement>(null)
  const change = useMutation({
    gcTime: 0,
    mutationKey: ['change-password', user.id],
    onMutate: () => client.cancelQueries({ queryKey: ['account-security', user.id] }),
    mutationFn: () => {
      const data = new FormData(form.current!)
      return api(
        'auth/change-password',
        'POST',
        {
          currentPassword: data.get('currentPassword'),
          newPassword: data.get('newPassword'),
        },
        { viewer: user.id },
      )
    },
    onSuccess: () => {
      form.current?.reset()
      return Promise.all([
        client.invalidateQueries({ queryKey: ['me'] }, { cancelRefetch: false }),
        client.invalidateQueries({ queryKey: ['account-security', user.id] }),
      ])
    },
  })
  return (
    <form
      ref={form}
      method="post"
      className={compact ? 'grid grid-cols-2 items-center gap-4' : 'space-y-5'}
      onInput={() => change.reset()}
      onSubmit={(event) => {
        event.preventDefault()
        if (!change.isPending) change.mutate()
      }}
    >
      <input type="hidden" autoComplete="username" value={user.email} />
      <label className="block font-medium">
        {t('当前密码')}
        <Input
          className="mt-2"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
          maxLength={128}
          readOnly={change.isPending}
        />
      </label>
      <label className="block font-medium">
        {t('新密码')}
        <Input
          className="mt-2"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={128}
          placeholder={t('8 至 128 个字符')}
          readOnly={change.isPending}
        />
      </label>
      <div className={compact ? 'col-span-2 flex items-center gap-4' : 'space-y-5'}>
        <p className={cn('flex-1 text-muted-foreground', compact && 'text-xs leading-5')}>
          {t('修改后，本浏览器将保持登录，其他设备和浏览器将退出登录。')}
        </p>
        <div className="flex justify-end">
          <Button disabled={change.isPending}>
            {change.isPending ? t('正在修改…') : t('修改密码')}
          </Button>
        </div>
      </div>
      {(change.error || change.isSuccess) && (
        <div className="col-span-2 text-right">
          {change.error && (
            <p role="alert" className="text-destructive">
              {change.error.message}
            </p>
          )}
          {change.isSuccess && <p role="status">{t('密码已修改')}</p>}
        </div>
      )}
    </form>
  )
}
