import { docsUrl, useT } from '@/i18n'
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowRight, ArrowUpRight, Eye, EyeOff } from 'lucide-react'
import { Brand, BrushStroke } from '@/components/brand'
import { Illustration } from './overview/illustration'
import './auth.css'
import { Button } from '@/components/ui/button'
import { ThemeSwitch } from '@/components/theme-switch'
import { LanguageSwitch } from '@/components/language-switch'
import { api, client } from '@/lib/api'
import type { RegistrationPolicy } from './registration'

export function AuthPage({ register, policy }: { register: boolean; policy?: RegistrationPolicy }) {
  const t = useT()
  const [visible, setVisible] = useState(false)
  const fragment = new URLSearchParams(location.hash.slice(1))
  const invitation = fragment.get('invitation')
  const [mode, update] = useState<
    'login' | 'register' | 'forgot' | 'reset' | 'verify' | 'change' | 'resend'
  >(
    register
      ? 'register'
      : fragment.has('reset')
        ? 'reset'
        : fragment.has('verify')
          ? 'verify'
          : fragment.has('change')
            ? 'change'
            : 'login',
  )
  const normal = mode === 'login' || mode === 'register'
  const enterEmail = normal || mode === 'forgot' || mode === 'resend'
  const blocked =
    register && (policy?.mode === 'CLOSED' || (policy?.mode === 'INVITE' && !invitation))
  const title = {
    login: t('欢迎回来'),
    register: t('注册账号'),
    forgot: t('找回密码'),
    reset: t('重置密码'),
    verify: t('验证邮箱'),
    change: t('确认改绑'),
    resend: t('重发验证邮件'),
  }[mode]
  const hint = {
    login: t('登录 Shunhua，进入你的工作空间'),
    register: blocked
      ? policy?.mode === 'CLOSED'
        ? t('平台已关闭注册')
        : t('请通过管理员发送的邀请链接注册')
      : policy?.domains.length
        ? t('允许注册的邮箱域名为 ') + policy.domains.join(t('、'))
        : t('创建 Shunhua 账号，加入团队空间'),
    forgot:
      policy?.mail === false
        ? t('平台未配置邮件服务，请联系平台管理员。')
        : t('输入登录邮箱，获取密码重置链接'),
    reset: t('设置新密码后，所有设备都需要重新登录'),
    verify: t('确认使用此邮箱登录 Shunhua'),
    change: t('确认后还需要在新邮箱中完成验证'),
    resend: t('输入待验证的登录邮箱'),
  }[mode]
  const submit = useMutation({
    gcTime: 0,
    mutationFn: async (form: FormData) => {
      if (mode === 'change' || mode === 'verify') {
        await api('auth/confirm-email', 'POST', { token: fragment.get(mode) })
        return mode === 'change' ? ('请前往新邮箱完成验证。' as const) : ('邮箱已验证。' as const)
      }
      if (mode === 'reset') {
        await api('auth/reset-password', 'POST', {
          newPassword: form.get('password'),
          token: fragment.get('reset'),
        })
        return '密码已重置，请使用新密码登录。' as const
      }
      if (mode === 'forgot' || mode === 'resend') {
        await api(
          mode === 'forgot' ? 'auth/request-password-reset' : 'auth/send-verification-email',
          'POST',
          { email: form.get('email') },
        )
        return '若该邮箱符合条件，邮件将很快送达，请检查收件箱和垃圾邮件。' as const
      }
      if (register && invitation) form.set('invitation', invitation)
      const result = await api<{ verify?: boolean }>(
        register ? 'auth/sign-up/email' : 'auth/sign-in/email',
        'POST',
        Object.fromEntries(form),
      )
      if (result.verify) return '请检查注册邮箱，完成验证后登录。' as const
    },
    onSuccess: async (notice) => {
      if (notice) return
      await client.cancelQueries({ queryKey: ['session'] })
      client.removeQueries({ queryKey: ['me'] })
      client.setQueryData(['session'], { signedIn: true })
    },
  })
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex h-16 items-center justify-between px-[clamp(18px,3.3vw,64px)] md:h-18">
        <Brand />
        <div className="flex items-center gap-1 sm:gap-2">
          <a href={docsUrl()} className="flex items-center gap-1 py-3 text-sm hover:text-link">
            {t('文档中心 ')}
            <ArrowUpRight size={14} />
          </a>
          <LanguageSwitch />
          <ThemeSwitch />
        </div>
      </header>
      <main className="auth relative isolate grid flex-1 place-items-center overflow-clip px-6 pt-10 pb-[clamp(3rem,12svh,9rem)]">
        <Illustration />
        <div className="sh-enter w-full min-w-0 max-w-[24rem]">
          <h1
            id="auth-title"
            className="relative mx-auto w-fit text-[clamp(2.25rem,4vw,3.25rem)] text-center leading-tight font-bold text-balance"
          >
            {title}
            <span className="text-ring">
              <BrushStroke />
            </span>
          </h1>
          <p className="mt-5 text-center break-words text-muted-foreground" role="status">
            {submit.data ? t(submit.data) : hint}
          </p>
          {!blocked && !(mode === 'forgot' && policy?.mail === false) && !submit.data && (
            <form
              key={mode}
              method="post"
              aria-labelledby="auth-title"
              className="mt-9 space-y-5 text-sm font-medium"
              onInput={() => {
                if (submit.isError) submit.reset()
              }}
              onSubmit={(e) => {
                e.preventDefault()
                if (!submit.isPending) submit.mutate(new FormData(e.currentTarget))
              }}
            >
              {register && (
                <div>
                  <label htmlFor="name">{t('姓名')}</label>
                  <input
                    className="field mt-2"
                    id="name"
                    name="name"
                    autoComplete="name"
                    required
                    maxLength={64}
                    pattern=".*\S.*"
                    placeholder={t('你的姓名')}
                  />
                </div>
              )}
              {enterEmail && (
                <div>
                  <label htmlFor="email">{t('邮箱')}</label>
                  <input
                    className="field mt-2"
                    id="email"
                    type="email"
                    name="email"
                    defaultValue={invitation ? (fragment.get('email') ?? '') : ''}
                    readOnly={register && Boolean(invitation && fragment.get('email'))}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    placeholder="name@example.com"
                  />
                </div>
              )}
              {(normal || mode === 'reset') && (
                <div>
                  <div className="flex items-baseline justify-between">
                    <label htmlFor="password">{mode === 'reset' ? t('新密码') : t('密码')}</label>
                    {mode !== 'login' && (
                      <span
                        id="password-hint"
                        className="text-xs font-normal text-muted-foreground"
                      >
                        {t('8 至 128 个字符')}
                      </span>
                    )}
                  </div>
                  <div className="relative mt-2">
                    <input
                      className="field pr-14"
                      aria-describedby={mode !== 'login' ? 'password-hint' : undefined}
                      id="password"
                      name="password"
                      type={visible ? 'text' : 'password'}
                      autoComplete={mode !== 'login' ? 'new-password' : 'current-password'}
                      minLength={8}
                      maxLength={128}
                      required
                      placeholder={register ? t('设置密码') : t('请输入密码')}
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="absolute top-1/2 right-0.5 size-12 -translate-y-1/2 text-muted-foreground hover:bg-transparent hover:text-foreground"
                      aria-label={t('显示密码')}
                      aria-pressed={visible}
                      onClick={() => setVisible(!visible)}
                    >
                      {visible ? <EyeOff /> : <Eye />}
                    </Button>
                  </div>
                </div>
              )}
              {register && (
                <p className="text-xs leading-5 text-muted-foreground">
                  {t(
                    '空间网关会记录调用的消息、文件与产物，获授权成员可查看历史通信。请勿传输未经授权的敏感信息。',
                  )}
                </p>
              )}
              {submit.error && (
                <p role="alert" className="text-destructive">
                  {submit.error.message}
                </p>
              )}
              <Button
                className="mt-2 h-12 w-full text-base"
                type="submit"
                disabled={submit.isPending}
              >
                {register
                  ? t('创建账号')
                  : mode === 'login'
                    ? t('登录')
                    : mode === 'forgot'
                      ? t('发送重置链接')
                      : title}{' '}
                <ArrowRight aria-hidden />
              </Button>
            </form>
          )}
          {mode === 'login' && (
            <div className="mt-1 flex justify-between">
              <Button
                variant="link"
                className="px-0"
                onClick={() => {
                  submit.reset()
                  update('forgot')
                }}
              >
                {t('忘记密码？')}
              </Button>
              {policy?.requireVerified && (
                <Button
                  variant="link"
                  className="px-0"
                  onClick={() => {
                    submit.reset()
                    update('resend')
                  }}
                >
                  {t('重发验证邮件')}
                </Button>
              )}
            </div>
          )}
          {normal && !submit.data ? (
            <div className="mt-3 text-center text-sm text-muted-foreground">
              {register
                ? t('已有账号？')
                : policy?.mode === 'CLOSED'
                  ? t('平台已关闭注册')
                  : policy?.mode === 'INVITE'
                    ? t('仅支持邀请注册')
                    : t('还没有账号？')}
              {(register || !policy || policy.mode === 'OPEN') && (
                <Button asChild variant="link" className="h-12 px-1 text-link">
                  <Link to={register ? '/login' : '/register'} replace>
                    {register ? t('返回登录') : t('注册账号')}
                  </Link>
                </Button>
              )}
            </div>
          ) : (
            <div className="mt-4 text-center">
              <Button asChild variant="link" className="text-link">
                <a href="/login">{t('返回登录')}</a>
              </Button>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
