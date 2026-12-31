import { useT } from '@/i18n'
import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Lines } from '@/components/loading'
import { X } from 'lucide-react'
import type { AdminUserDetail } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api } from '@/lib/api'
import { Person } from '../person'
import { Departure } from './departure'
import { EditUser, Revoke, UserStatus, profileLabels } from './actions'
import { formatDate, Logs } from './logs'

type Props = { viewer: string; id: string; close: () => void }
const sections = [
  '基本资料',
  '所属空间',
  '智能体',
  '登录会话',
  '个人密钥',
  '操作日志',
  '登录日志',
] as const

function Profile({ user, viewer, close }: Omit<Props, 'id'> & { user: AdminUserDetail }) {
  const t = useT()
  const [editing, edit] = useState(false)
  const rows = [
    [t('用户 ID'), user.id],
    [t('姓名'), user.name],
    [t('登录邮箱'), user.email],
    [t('邮箱验证'), user.emailVerified ? t('已验证') : t('未验证')],
    [t('平台角色'), user.role === 'ADMIN' ? t('平台管理员') : t('普通用户')],
    [t('注册时间'), formatDate(user.createdAt)],
    [t('最近登录'), formatDate(user.lastLoginAt)],
    ...(Object.keys(profileLabels) as (keyof typeof profileLabels)[]).map((key) => [
      t(profileLabels[key]),
      user[key],
    ]),
    [t('管理员备注'), user.note],
  ]
  if (user.departedAt) rows.push([t('离开时间'), formatDate(user.departedAt)])
  else if (user.disabled)
    rows.push(
      [t('停用原因'), user.disabledReason],
      [t('恢复时间'), user.disabledUntil ? formatDate(user.disabledUntil) : t('手动恢复')],
    )
  if (!user.departedAt && user.mustChangePassword)
    rows.push([t('密码状态'), t('下次登录需要修改密码')])
  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <h3 className="font-semibold">{t('基本资料')}</h3>
        {!user.departedAt && (
          <Button variant="outline" size="sm" onClick={() => edit(true)}>
            {t('编辑资料')}
          </Button>
        )}
      </div>
      <dl className="mb-6 space-y-3">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[6rem_1fr] gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-all">{value || '—'}</dd>
          </div>
        ))}
      </dl>
      {editing && <EditUser user={user} close={() => edit(false)} />}
      {viewer !== user.id && user.role === 'USER' && <Departure user={user} close={close} />}
    </>
  )
}

function Sessions({ user }: { user: AdminUserDetail }) {
  const t = useT()
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {t('有效会话（')}
          {user.sessions.length}
          {t('）')}
        </h3>
        {!!user.sessions.length && <Revoke user={user} kind="session" />}
      </div>
      <ul className="divide-y">
        {user.sessions.map((s) => (
          <li key={s.id} className="space-y-2 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="break-all">{s.ipAddress ?? t('未知 IP')}</p>
              <Revoke
                user={user}
                kind="session"
                id={s.id}
                label={(s.ipAddress ?? t('未知 IP')) + ' · ' + formatDate(s.createdAt)}
              />
            </div>
            <p className="break-all text-muted-foreground">{s.userAgent ?? t('未知设备')}</p>
            <p className="text-xs text-muted-foreground">
              {formatDate(s.createdAt)}
              {t(' 创建 · ')}
              {formatDate(s.expiresAt)}
              {t(' 到期')}
            </p>
          </li>
        ))}
      </ul>
    </>
  )
}

function Keys({ user }: { user: AdminUserDetail }) {
  const t = useT()
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {t('个人密钥（')}
          {user.keys.length}
          {t('）')}
        </h3>
        {!!user.keys.length && <Revoke user={user} kind="key" />}
      </div>
      <ul className="divide-y">
        {user.keys.map((k) => (
          <li key={k.spaceId} className="space-y-2 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="break-all">{k.spaceName}</p>
              <Revoke user={user} kind="key" id={k.spaceId} label={k.spaceName} />
            </div>
            <p className="text-xs text-muted-foreground">
              {t('签发时间 · ')}
              {formatDate(k.keyCreatedAt)} /{' '}
              {k.keyExpiresAt ? t('到期时间 · ') + formatDate(k.keyExpiresAt) : t('长期有效')}
              {t(' / 最后使用 · ')}
              {formatDate(k.keyUsedAt)}
            </p>
          </li>
        ))}
      </ul>
    </>
  )
}

export function UserDetail({ viewer, id, close }: Props) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    dialog.current?.showModal()
  }, [])
  const query = useQuery({
    queryKey: ['users', 'detail', id],
    queryFn: () => api<AdminUserDetail>('admin/users/' + id),
    gcTime: 0,
  })
  const user = query.data
  return (
    <dialog
      ref={dialog}
      onClose={(event) => {
        // 交接、改资料等子弹窗关闭后保留当前详情与选项卡。
        if (event.target === event.currentTarget) close()
      }}
      aria-labelledby="user-detail-title"
      className="ml-auto h-dvh max-h-dvh w-full max-w-[min(100vw,42rem)] bg-popover text-sm text-popover-foreground shadow-xl backdrop:bg-black/40 open:flex open:flex-col"
    >
      <div className="flex shrink-0 items-center justify-between p-5 pb-3 sm:px-7">
        <h2 className="text-xl font-semibold" id="user-detail-title">
          {t('用户详情')}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('关闭用户详情')}
          onClick={() => dialog.current?.close()}
        >
          <X />
        </Button>
      </div>
      {query.error ? (
        <p className="p-5 text-destructive" role="alert">
          {query.error.message}
        </p>
      ) : !user ? (
        <Lines label={t('正在读取用户…')} rows={6} className="p-5 sm:px-7" />
      ) : (
        <>
          <div className="flex items-center justify-between gap-4 px-5 pb-5 sm:px-7">
            <Person user={user} />
            <span className="shrink-0">
              <UserStatus user={user} />
            </span>
          </div>
          <Tabs defaultValue={sections[0]} className="min-h-0 flex-1 gap-0">
            <div className="border-b px-5 pb-4 sm:px-7">
              <TabsList
                aria-label={t('用户详情')}
                className="grid h-auto w-full grid-cols-4 gap-0.5 sm:flex"
              >
                {sections.map((label) => (
                  <TabsTrigger className="h-8 px-1 text-xs sm:text-sm" key={label} value={label}>
                    {t(label)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 sm:px-7">
              <TabsContent value="基本资料">
                <Profile user={user} viewer={viewer} close={close} />
              </TabsContent>
              <TabsContent value="所属空间">
                <h3 className="font-semibold">
                  {t('所属空间（')}
                  {user.memberships.length}
                  {t('）')}
                </h3>
                <ul className="divide-y">
                  {user.memberships.map((m) => (
                    <li key={m.spaceId} className="space-y-1 py-4">
                      <p className="break-all">{m.spaceName}</p>
                      <p className="text-muted-foreground">
                        {{ OWNER: t('所有者'), ADMIN: t('管理员'), MEMBER: t('普通成员') }[m.role]}{' '}
                        · {formatDate(m.joinedAt)}
                        {t(' 加入')}
                      </p>
                    </li>
                  ))}
                </ul>
              </TabsContent>
              <TabsContent value="智能体">
                <h3 className="font-semibold">
                  {t('负责的智能体（')}
                  {user.agents.length}
                  {t('）')}
                </h3>
                <ul className="divide-y">
                  {user.agents.map((a) => (
                    <li key={a.id} className="space-y-1 py-4 break-all">
                      <p>{a.name}</p>
                      <p className="text-muted-foreground">
                        {a.spaceName} · {a.disabled ? t('已停用') : t('已启用')}
                      </p>
                    </li>
                  ))}
                </ul>
              </TabsContent>
              <TabsContent value="登录会话">
                <Sessions user={user} />
              </TabsContent>
              <TabsContent value="个人密钥">
                <Keys user={user} />
              </TabsContent>
              <TabsContent value="操作日志">
                <Logs kind="audit" userId={id} />
              </TabsContent>
              <TabsContent value="登录日志">
                <Logs kind="login" userId={id} />
              </TabsContent>
            </div>
          </Tabs>
        </>
      )}
    </dialog>
  )
}
