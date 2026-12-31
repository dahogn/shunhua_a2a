import { useIsMutating, useQuery } from '@tanstack/react-query'
import type { AccountSecurity } from '@shunhua/contracts'
import Bowser from 'bowser'
import { Monitor, Smartphone, Tablet } from 'lucide-react'
import { ActionDialog } from '@/components/action-dialog'
import { Lines } from '@/components/loading'
import { Button } from '@/components/ui/button'
import { dateFormat, useT } from '@/i18n'
import { api, client } from '@/lib/api'

type Session = AccountSecurity['sessions'][number]
type Login = AccountSecurity['logins'][number]
const when = dateFormat({ dateStyle: 'medium', timeStyle: 'medium', hour12: false })

function Device({ entry }: { entry: Session | Login }) {
  const t = useT()
  const info = entry.userAgent ? Bowser.parse(entry.userAgent) : null
  const type = info?.platform.type
  const Icon = type === 'mobile' ? Smartphone : type === 'tablet' ? Tablet : Monitor
  const label = [info?.browser.name, info?.os.name].filter(Boolean).join(' · ')
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Icon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="font-medium break-words">{label || t('未知设备')}</p>
        <p className="mt-1 text-xs break-words text-muted-foreground tabular-nums">
          <time dateTime={entry.createdAt}>{when(new Date(entry.createdAt))}</time>
          {' · '}
          {entry.ipAddress ?? t('未知 IP')}
        </p>
      </div>
    </div>
  )
}

function SignOut({ viewer, session }: { viewer: string; session?: Session }) {
  const t = useT()
  const label = session ? t('退出此设备') : t('退出其他设备')
  return (
    <ActionDialog
      trigger={label}
      variant={session ? 'ghost' : 'outline'}
      size="sm"
      title={label}
      detail={
        session
          ? t('该浏览器需要重新登录。')
          : t('除当前浏览器外，所有已登录的设备都需要重新登录。')
      }
      danger
      confirm={t('确认退出登录')}
      run={async () => {
        try {
          await api('me/sessions/revoke', 'POST', session ? { id: session.id } : { others: true }, {
            viewer,
          })
        } catch (error) {
          await client.invalidateQueries({ queryKey: ['account-security', viewer] })
          throw error
        }
      }}
    >
      {session && <Device entry={session} />}
    </ActionDialog>
  )
}

export function SignInActivity({ viewer }: { viewer: string }) {
  const t = useT()
  const changing = useIsMutating({ mutationKey: ['change-password', viewer] })
  const query = useQuery({
    queryKey: ['account-security', viewer],
    queryFn: ({ signal }) =>
      api<AccountSecurity>('me/security', 'GET', undefined, { viewer, signal }),
    enabled: !changing,
    gcTime: 0,
    refetchInterval: 15000,
  })
  if (query.isPending) return <Lines label={t('正在加载登录设备和记录…')} className="mt-6" />
  if (query.isError)
    return (
      <div role="alert" className="mt-6 flex items-center gap-3 text-destructive">
        {query.error.message}
        <Button size="sm" variant="outline" onClick={() => query.refetch()}>
          {t('重试')}
        </Button>
      </div>
    )
  const { sessions, logins } = query.data
  return (
    <>
      <section aria-label={t('登录设备')} className="mt-4 border-t pt-3">
        <div className="flex min-h-8 items-center justify-between gap-3">
          <h3 className="font-semibold">{t('登录设备')}</h3>
          {sessions.length > 1 && <SignOut viewer={viewer} />}
        </div>
        <ul className="divide-y">
          {sessions.map((session) => (
            <li key={session.id} className="flex items-center justify-between gap-3 py-2">
              <Device entry={session} />
              {session.current ? (
                <span className="shrink-0 rounded-full bg-muted px-3 py-1 text-xs font-medium">
                  {t('当前设备')}
                </span>
              ) : (
                <SignOut viewer={viewer} session={session} />
              )}
            </li>
          ))}
        </ul>
      </section>
      <section aria-label={t('最近登录记录')} className="mt-2 border-t pt-4">
        <h3 className="mb-1 font-semibold">{t('最近登录记录')}</h3>
        {!logins.length && <p className="pt-2 text-muted-foreground">{t('暂无记录')}</p>}
        <ul className="divide-y">
          {logins.map((login) => (
            <li key={login.id} className="flex items-center justify-between gap-3 py-2">
              <Device entry={login} />
              <span
                className={
                  login.success
                    ? 'shrink-0 text-xs text-teal-700 dark:text-teal-300'
                    : 'shrink-0 text-xs text-destructive'
                }
              >
                {login.success ? t('登录成功') : t('登录失败')}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}
