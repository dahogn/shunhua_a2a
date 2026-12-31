import { useT } from '@/i18n'
import { useRef, useState } from 'react'
import type { AdminUser } from '@shunhua/contracts'
import {
  Ban,
  Ellipsis,
  KeyRound,
  LogOut,
  Mail,
  MailCheck,
  Pencil,
  RotateCcw,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { ActionDialog } from '@/components/action-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

export function UserStatus({ user }: { user: AdminUser }) {
  const t = useT()
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span
        className={cn(
          'size-2 rounded-full',
          user.departedAt
            ? 'bg-muted-foreground'
            : user.disabled
              ? 'bg-destructive'
              : 'bg-teal-600',
        )}
      />
      {user.departedAt ? t('已离开') : user.disabled ? t('已停用') : t('账号正常')}
    </span>
  )
}

export const profileLabels = {
  studentNo: '工号',
  identityType: '身份类型',
  affiliation: '所属机构',
  department: '部门',
} as const

export function Revoke({
  user,
  kind,
  id,
  label,
  close,
}: {
  user: AdminUser
  kind: 'session' | 'key'
  id?: string
  label?: string
  close?: () => void
}) {
  const t = useT()
  const key = kind === 'key'
  const verb = key ? t('撤销') : t('强制退出')
  const title = key
    ? id
      ? t('撤销个人密钥')
      : t('撤销全部个人密钥')
    : id
      ? t('强制退出登录会话')
      : t('强制退出全部登录会话')
  return (
    <ActionDialog
      trigger={close ? undefined : id ? verb : title}
      size="sm"
      variant="outline"
      danger
      title={title}
      detail={
        t('{{email}} · {{label}}。', { email: user.email, label: label ?? t('全部') }) +
        (key ? t('撤销后使用此密钥的程序将无法发起新的请求。') : t('相关设备将需要重新登录。'))
      }
      confirm={t('确认{{verb}}', { verb })}
      onClose={close}
      run={() => api('admin/users/' + user.id + '/revoke', 'POST', { kind, id })}
    />
  )
}

type Action =
  | 'view'
  | 'edit'
  | 'role'
  | 'status'
  | 'session'
  | 'key'
  | 'change-email'
  | 'verify-email'
  | 'reset-password'
  | 'force-password'

const mails = {
  'change-email': ['更换邮箱', '将先向原邮箱发送确认邮件，确认后再验证新邮箱。'],
  'verify-email': ['发送验证邮件', '用户可通过收到的邮件验证邮箱归属。'],
  'reset-password': ['重置密码', '用户可通过收到的邮件自行设置新密码。'],
} as const

export function UserActions({
  user,
  viewer,
  show,
}: {
  user: AdminUser
  viewer: string
  show: (id: string) => void
}) {
  const t = useT()
  const [action, setAction] = useState<Action>()
  const next = useRef<Action | undefined>(undefined)
  const trigger = useRef<HTMLButtonElement>(null)
  const choose = (value: Action) => () => {
    next.current = value
  }
  const close = () => {
    setAction(undefined)
    trigger.current?.focus()
  }
  const admin = user.role === 'ADMIN'
  const roleAction = admin ? t('撤销平台管理员') : t('设为平台管理员')
  const mail =
    action === 'reset-password' || action === 'verify-email' || action === 'change-email'
      ? action
      : null
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" ref={trigger} aria-label={t('管理 ') + user.email}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="min-w-44 rounded-xl p-1.5 shadow-lg [&_[role=menuitem]]:rounded-lg [&_[role=menuitem]]:p-2"
          align="end"
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            if (!next.current) return
            event.preventDefault()
            if (next.current === 'view') show(user.id)
            else setAction(next.current)
            next.current = undefined
          }}
        >
          <DropdownMenuItem onSelect={choose('view')}>
            <UserRound />
            {t('查看详情')}
          </DropdownMenuItem>
          {!user.departedAt && (
            <>
              <DropdownMenuItem onSelect={choose('edit')}>
                <Pencil />
                {t('编辑资料')}
              </DropdownMenuItem>
              {!user.disabled && (
                <>
                  {user.emailVerified ? (
                    <DropdownMenuItem onSelect={choose('change-email')}>
                      <Mail />
                      {t('更换邮箱')}
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={choose('verify-email')}>
                      <MailCheck />
                      {t('发送验证邮件')}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={choose('reset-password')}>
                    <KeyRound />
                    {t('重置密码')}
                  </DropdownMenuItem>
                  {!admin && !user.mustChangePassword && (
                    <DropdownMenuItem onSelect={choose('force-password')}>
                      <KeyRound />
                      {t('要求下次登录修改密码')}
                    </DropdownMenuItem>
                  )}
                  {viewer !== user.id && (
                    <DropdownMenuItem onSelect={choose('role')}>
                      <ShieldCheck />
                      {roleAction}
                    </DropdownMenuItem>
                  )}
                </>
              )}
              <DropdownMenuSeparator />
              {!user.disabled && (
                <DropdownMenuItem onSelect={choose('session')}>
                  <LogOut />
                  {t('强制退出登录')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={choose('key')}>
                <KeyRound />
                {t('撤销个人密钥')}
              </DropdownMenuItem>
              {!admin && viewer !== user.id && (
                <DropdownMenuItem
                  onSelect={choose('status')}
                  className={!user.disabled ? 'text-destructive focus:text-destructive' : ''}
                >
                  {user.disabled ? (
                    <>
                      <RotateCcw />
                      {t('恢复账号')}
                    </>
                  ) : (
                    <>
                      <Ban className="text-destructive" />
                      {t('停用账号')}
                    </>
                  )}
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {action === 'edit' && <EditUser user={user} close={close} />}
      {action === 'force-password' && (
        <ActionDialog
          title={t('要求下次登录修改密码')}
          detail={t(
            '{{email}} 的所有登录会话将失效。下次登录后需修改密码才能进入工作空间。个人密钥仍可使用。',
            { email: user.email },
          )}
          confirm={t('确认并退出所有会话')}
          danger
          onClose={close}
          run={() => api('admin/users/' + user.id, 'PATCH', { mustChangePassword: true })}
        />
      )}
      {action === 'role' && (
        <ActionDialog
          title={roleAction}
          confirm={t('确认更改')}
          onClose={close}
          danger
          detail={t('{{email}} 将变为{{value}}。更改后该用户需要重新登录。', {
            email: user.email,
            value: admin ? t('普通用户') : t('平台管理员，可管理整个平台的用户、角色和注册策略'),
          })}
          run={() => api('admin/users/' + user.id, 'PATCH', { role: admin ? 'USER' : 'ADMIN' })}
        />
      )}
      {action === 'status' && (
        <StatusDialog users={[user]} disabled={!user.disabled} close={close} />
      )}
      {(action === 'session' || action === 'key') && (
        <Revoke user={user} kind={action} close={close} />
      )}
      {mail && (
        <ActionDialog
          title={t(mails[mail][0])}
          detail={user.email + ' · ' + t(mails[mail][1])}
          confirm={t('确认发送')}
          onClose={close}
          run={(_, form) =>
            api(
              'admin/users/' + user.id + '/' + mail,
              'POST',
              mail === 'change-email' ? { email: form.get('email') } : {},
            )
          }
        >
          {mail === 'change-email' && (
            <label>
              {t('新邮箱')}
              <Input
                type="email"
                name="email"
                autoComplete="off"
                required
                maxLength={254}
                className="mt-2"
              />
            </label>
          )}
        </ActionDialog>
      )}
    </>
  )
}

export function EditUser({ user, close }: { user?: AdminUser; close: () => void }) {
  const t = useT()
  return (
    <ActionDialog
      wide
      title={user ? t('编辑资料') : t('添加用户')}
      detail={
        user
          ? t('编辑 {{email}} 的资料。管理员备注仅平台管理员可见。', { email: user.email })
          : t('创建普通用户。请通过安全渠道单独交付临时密码，用户首次登录后需要修改密码。')
      }
      confirm={user ? t('保存修改') : t('创建用户')}
      onClose={close}
      run={(_, form) =>
        api(
          user ? 'admin/users/' + user.id : 'admin/users',
          user ? 'PATCH' : 'POST',
          Object.fromEntries(form),
        )
      }
    >
      <div className="grid gap-4 sm:grid-cols-2 [&_input]:mt-2">
        <label className={user ? 'sm:col-span-2' : ''}>
          {t('姓名')}
          <Input name="name" maxLength={64} required autoComplete="off" defaultValue={user?.name} />
        </label>
        {!user && (
          <>
            <label>
              {t('登录邮箱')}
              <Input name="email" type="email" maxLength={254} required autoComplete="off" />
            </label>
            <label className="sm:col-span-2">
              {t('临时密码')}
              <Input
                name="password"
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                placeholder={t('8 至 128 个字符')}
              />
            </label>
          </>
        )}
        {(Object.keys(profileLabels) as (keyof typeof profileLabels)[]).map((key) => (
          <label key={key}>
            {t(profileLabels[key])}
            <Input
              name={key}
              maxLength={64}
              autoComplete="off"
              defaultValue={user?.[key] ?? ''}
              placeholder={key === 'identityType' ? t('例如，员工、外部顾问') : t('选填')}
            />
          </label>
        ))}
        <label className="sm:col-span-2">
          {t('管理员备注')}
          <Input
            name="note"
            maxLength={500}
            defaultValue={user?.note ?? ''}
            autoComplete="off"
            placeholder={t('选填，最多 500 字，请勿填写密码或密钥')}
          />
        </label>
      </div>
    </ActionDialog>
  )
}

export function StatusDialog({
  users,
  disabled,
  batch,
  close,
  onSuccess,
}: {
  users: AdminUser[]
  disabled: boolean
  batch?: boolean
  close?: () => void
  onSuccess?: () => void
}) {
  const t = useT()
  const verb = disabled ? t('停用') : t('恢复')
  const question = batch
    ? t('确认{{verb}}所选的 {{count}} 个账号？', { verb, count: users.length })
    : t('确认{{verb}} {{email}} 的账号？', { verb, email: users[0].email })
  return (
    <ActionDialog
      trigger={batch ? t('批量{{verb}}（{{length}}）', { verb, length: users.length }) : undefined}
      variant="outline"
      size="sm"
      title={disabled ? t('停用账号') : t('恢复账号')}
      danger={disabled}
      confirm={t('确认{{verb}}', { verb })}
      onClose={close}
      detail={
        question +
        (disabled
          ? t('停用后将清除登录会话，个人密钥暂停使用。空间内的智能体继续运行。')
          : t('恢复后用户可以重新登录，未撤销的个人密钥将重新生效。'))
      }
      run={async (_, form) => {
        const until = form.get('until')
        const body = {
          disabled,
          reason: form.get('reason'),
          disabledUntil: until ? new Date(String(until)).toISOString() : undefined,
        }
        if (batch) await api('admin/users', 'PATCH', { ...body, ids: users.map((u) => u.id) })
        else await api('admin/users/' + users[0].id, 'PATCH', body)
        onSuccess?.()
      }}
    >
      {batch && (
        <ul className="mb-4 max-h-32 overflow-y-auto rounded-lg bg-muted p-3 text-xs break-all">
          {users.map((u) => (
            <li key={u.id}>{u.email}</li>
          ))}
        </ul>
      )}
      <label>
        {disabled ? t('停用原因') : t('恢复原因')}
        <Input
          name="reason"
          className="mt-2"
          maxLength={500}
          placeholder={t('选填，最多 500 字')}
          autoComplete="off"
        />
      </label>
      {disabled && (
        <label className="mt-4 block">
          {t('自动恢复时间')}
          <Input className="mt-2" type="datetime-local" name="until" />
          <span className="mt-2 block text-xs text-muted-foreground">
            {t('按本地时间设置，留空则需手动恢复。')}
          </span>
        </label>
      )}
    </ActionDialog>
  )
}
