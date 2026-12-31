import { dateFormat, useT } from '@/i18n'
import { useId, useRef, useState } from 'react'
import { retentionLabel } from '@/lib/retention'
import { useQuery } from '@tanstack/react-query'
import type { Roster, Space, Workspace } from '@shunhua/contracts'
import { Crown, Pencil, ShieldCheck, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RenameSpace } from './space-row'
import { ActionDialog } from '@/components/action-dialog'
import { api, client } from '@/lib/api'
import { ListLoading } from '@/components/loading'
import { Person } from './person'
import { EditListing } from './space-listing'

const roleNames = { OWNER: '所有者', ADMIN: '管理员', MEMBER: '普通成员' } as const
const row = 'flex flex-wrap items-center justify-between gap-3 p-4 text-sm sm:px-5'
const list = 'divide-y rounded-xl border bg-card'

const day = 86400
function RetentionSettings({ space, manage }: { space: Space; manage: boolean }) {
  const t = useT()
  const id = useId()
  const seconds = space.retentionSeconds ?? null
  const revision = useRef(space.accessRevision)
  const initial = seconds === null ? 'always' : seconds === 0 ? 'metadata' : 'days'
  const [mode, select] = useState(initial)
  const [days, setDays] = useState('')
  const duration = mode === 'always' ? null : mode === 'metadata' ? 0 : Number(days) * day
  const shorter = duration !== null && (seconds === null || duration < seconds)
  return (
    <section className={row}>
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <h2 className="font-medium">
          {t('通信正文 · ')}
          {retentionLabel(seconds)}
        </h2>
        <p className="text-muted-foreground">
          {t('适用于调用记录、个人历史和回放。调用状态与任务归属单独保留。')}
        </p>
      </div>
      {manage && (
        <ActionDialog
          trigger={t('设置留存期限')}
          variant="outline"
          title={t('设置正文留存期限')}
          detail={t(
            '消息、附件、产物和会话标题从调用开始计时。缩短期限会影响已有记录，延长期限仅适用于新调用。',
          )}
          confirm={shorter ? t('确认缩短期限') : t('保存')}
          danger={shorter}
          onOpen={() => {
            revision.current = space.accessRevision
            select(initial)
            setDays(String(seconds && seconds % day === 0 ? seconds / day : 30))
          }}
          run={async () => {
            try {
              return await api('spaces/' + space.id + '/retention', 'PATCH', {
                retentionSeconds: duration,
                revision: revision.current,
              })
            } catch (error) {
              await client.invalidateQueries({ queryKey: ['me'] })
              throw error
            }
          }}
        >
          <fieldset>
            <legend className="sr-only">{t('保存范围')}</legend>
            {[
              ['metadata', t('仅保留元数据')],
              ['days', t('按天保留正文')],
              ['always', t('长期保留正文')],
            ].map(([value, label]) => (
              <div key={value} className="flex min-h-12 items-center gap-2">
                <input
                  id={id + value}
                  type="radio"
                  name="policy"
                  checked={mode === value}
                  onChange={() => select(value)}
                  className="size-4 accent-primary"
                />
                <label
                  htmlFor={id + value}
                  className="flex min-h-12 flex-1 cursor-pointer items-center"
                >
                  {label}
                </label>
                {value === 'days' && (
                  <>
                    <Input
                      id={id + '-days'}
                      type="number"
                      required
                      disabled={mode !== value}
                      min={1}
                      max={3650}
                      step={1}
                      className="w-20"
                      value={days}
                      onChange={(e) => setDays(e.target.value)}
                    />
                    <label htmlFor={id + '-days'}>
                      <span className="sr-only">{t('保留天数，单位为')}</span>
                      {t('天')}
                    </label>
                  </>
                )}
              </div>
            ))}
          </fieldset>
          {shorter && (
            <div
              key={duration}
              className="mt-3 flex gap-2 rounded-lg bg-destructive/5 p-3 text-destructive"
            >
              <input
                id={id + '-confirm'}
                className="mt-0.5 size-4 shrink-0 accent-destructive"
                type="checkbox"
                required
              />
              <label htmlFor={id + '-confirm'} className="cursor-pointer">
                {duration === 0 ? t('我确认清除全部已有正文。') : t('我确认清除超出期限的正文。')}
                {t('清除后无法恢复。')}
              </label>
            </div>
          )}
        </ActionDialog>
      )}
    </section>
  )
}

const submitted = dateFormat({ dateStyle: 'medium', timeStyle: 'short' })

function JoinRequests({ space, requests }: { space: Space; requests: Roster['joinRequests'] }) {
  const t = useT()
  return (
    <section className="mb-7">
      <h2 className="mb-3 font-medium">
        {t('加入申请')} <span className="text-sm text-muted-foreground">({requests.length})</span>
      </h2>
      <ul className={list}>
        {requests.map(({ id, user, createdAt, note }) => {
          const url = 'spaces/' + space.id + '/join-requests/' + id
          const applicant = { name: user.name, email: user.email, space: space.name }
          return (
            <li key={id} className={row}>
              <div className="min-w-0 flex-1">
                <Person user={user} />
                {note && <p className="ms-12 mt-2 break-words whitespace-pre-wrap">{note}</p>}
              </div>
              <time dateTime={createdAt} className="text-xs text-muted-foreground">
                {submitted(new Date(createdAt))}
              </time>
              <div className="flex items-center gap-2">
                <ActionDialog
                  trigger={
                    <>
                      {t('拒绝')}
                      <span className="sr-only">{user.email}</span>
                    </>
                  }
                  title={t('拒绝加入申请')}
                  detail={t(
                    '拒绝 {{name}}（{{email}}）加入「{{space}}」的申请？对方可以重新申请。',
                    applicant,
                  )}
                  confirm={t('确认拒绝')}
                  size="sm"
                  variant="outline"
                  run={() => api(url + '/reject', 'POST')}
                />
                <ActionDialog
                  trigger={
                    <>
                      {t('通过')}
                      <span className="sr-only">{user.email}</span>
                    </>
                  }
                  title={t('通过加入申请')}
                  detail={t(
                    '允许 {{name}}（{{email}}）以普通成员身份加入「{{space}}」？对方可以按空间授权使用服务和查看历史通信。',
                    applicant,
                  )}
                  confirm={t('确认通过')}
                  size="sm"
                  run={() => api(url + '/approve', 'POST')}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

type MembersProps = Pick<Workspace['memberships'][number], 'space' | 'role'> & { viewer: string }

export function Members({ space, viewer, role: currentRole }: MembersProps) {
  const t = useT()
  const [editing, edit] = useState(false)
  const path = 'spaces/' + space.id
  const query = useQuery({
    queryKey: ['members', viewer, space.id, currentRole],
    queryFn: () => api<Roster>(path + '/members'),
    refetchInterval: 15000,
    gcTime: 0,
  })
  if (query.isError) return <p role="alert">{query.error.message}</p>
  if (!query.data)
    return (
      <>
        <h1 className="mb-7 min-h-10 text-3xl font-semibold tracking-tight break-all">
          {space.name}
        </h1>
        <h2 className="mb-3 font-medium">{t('空间成员')}</h2>
        <ListLoading label={t('正在读取成员…')} avatar />
      </>
    )
  const { role, members, invitations, joinRequests } = query.data
  return (
    <>
      <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex items-center gap-2">
            {editing && role !== 'MEMBER' ? (
              <RenameSpace space={space} close={() => edit(false)} />
            ) : (
              <>
                <h1 className="text-3xl font-semibold tracking-tight break-all">{space.name}</h1>
                {role !== 'MEMBER' && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('修改空间名称')}
                    title={t('修改空间名称')}
                    onClick={() => edit(true)}
                  >
                    <Pencil />
                  </Button>
                )}
              </>
            )}
          </div>
          <p className="mt-2 text-xs break-all text-muted-foreground">
            {t('空间 ID · ')}
            <code className="select-all">{space.id}</code>
          </p>
        </div>
        {role !== 'MEMBER' && (
          <ActionDialog
            trigger={
              <>
                <UserPlus />
                {t('邀请成员')}
              </>
            }
            title={t('邀请成员')}
            detail={t('输入对方已注册的邮箱。对方登录并接受邀请后，即可加入空间。')}
            field="email"
            confirm={t('发送邀请')}
            run={(email) => api(path + '/invitations', 'POST', { email })}
          />
        )}
      </div>
      {role !== 'MEMBER' && joinRequests.length > 0 && (
        <JoinRequests space={space} requests={joinRequests} />
      )}
      <div className={list + ' mb-7'}>
        <section className={row}>
          <div className="min-w-0 flex-1 basis-60 space-y-1">
            <h2 className="font-medium">
              {space.listed ? t('空间展示 · 公开展示') : t('空间展示 · 仅限邀请')}
            </h2>
            <p className="break-words text-muted-foreground">
              {space.listed
                ? space.description ||
                  t(
                    '本站登录用户可以看到空间名称、简介、所有者姓名和默认可见的智能体数量。加入需经审核。',
                  )
                : t('仅已加入的成员可以在「发现空间」中看到此空间。')}
            </p>
          </div>
          {role !== 'MEMBER' && <EditListing space={space} />}
        </section>
        <RetentionSettings space={space} manage={role !== 'MEMBER'} />
      </div>
      <h2 className="mb-3 font-medium">
        {t('空间成员 ')}
        <span className="text-sm text-muted-foreground">({members.length})</span>
      </h2>
      <ul className={'sh-enter ' + list}>
        {members.map(({ user, role: target }) => {
          const self = viewer === user.id
          const url = path + '/members/' + user.id
          const change = target === 'ADMIN' ? t('设为普通成员') : t('设为管理员')
          const remove = self ? t('退出空间') : t('移除')
          return (
            <li key={user.id} className={row}>
              <Person user={user} />
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-xs">
                  {target === 'OWNER' ? (
                    <Crown size={14} />
                  ) : target === 'ADMIN' ? (
                    <ShieldCheck size={14} />
                  ) : null}
                  {t(roleNames[target])}
                </span>
                {role === 'OWNER' && target !== 'OWNER' && (
                  <ActionDialog
                    trigger={change}
                    title={change}
                    variant="outline"
                    size="sm"
                    detail={t('确认将 {{name}}（{{email}}）{{change}}？', {
                      name: user.name,
                      email: user.email,
                      change,
                    })}
                    confirm={t('确认更改')}
                    run={() => api(url, 'PATCH', { role: target === 'ADMIN' ? 'MEMBER' : 'ADMIN' })}
                  />
                )}
                {role === 'OWNER' && target !== 'OWNER' && (
                  <ActionDialog
                    trigger={t('转让所有权')}
                    title={t('转让空间所有权')}
                    detail={t(
                      '确认将「{{name}}」转让给 {{name2}}（{{email}}）？你将成为空间管理员，由对方决定管理员任免和空间删除。',
                      { name: space.name, name2: user.name, email: user.email },
                    )}
                    confirm={t('确认转让')}
                    variant="ghost"
                    size="sm"
                    danger
                    run={() => api(url + '/ownership', 'POST', {})}
                  />
                )}
                {target !== 'OWNER' &&
                  (self || role === 'OWNER' || (role === 'ADMIN' && target === 'MEMBER')) && (
                    <ActionDialog
                      trigger={remove}
                      title={remove}
                      variant="ghost"
                      size="sm"
                      danger
                      detail={
                        self
                          ? t(
                              '退出「{{name}}」后你的个人密钥失效。智能体和凭证留在空间，由管理员接管。请提醒管理员轮换 Client 密钥并核对上游账号用量。',
                              { name: space.name },
                            )
                          : t(
                              '确认将 {{name}}（{{email}}）移出空间？成员的个人密钥将失效。请接管其智能体，按需轮换 Client 密钥并核对上游账号用量。',
                              { name: user.name, email: user.email },
                            )
                      }
                      confirm={self ? t('确认退出') : t('确认移除')}
                      run={() => api(url, 'DELETE')}
                    />
                  )}
              </div>
            </li>
          )
        })}
      </ul>
      {invitations.length > 0 && (
        <>
          <h2 className="mt-9 mb-3 font-medium">{t('等待加入')}</h2>
          <ul className={list}>
            {invitations.map(({ id, user }) => (
              <li key={id} className={row}>
                <Person user={user} />
                <ActionDialog
                  trigger={t('撤回邀请')}
                  title={t('撤回邀请')}
                  detail={t('撤回发给 {{email}} 的邀请？', { email: user.email })}
                  confirm={t('确认撤回')}
                  variant="outline"
                  size="sm"
                  run={() => api(path + '/invitations/' + id, 'DELETE')}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
