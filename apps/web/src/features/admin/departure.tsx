import { useT } from '@/i18n'
import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FormLoading } from '@/components/loading'
import type { AdminUserDetail, Profile, SpaceRole } from '@shunhua/contracts'
import { ActionDialog } from '@/components/action-dialog'
import { SelectField, SelectItem } from '@/components/ui/select'
import { api } from '@/lib/api'

const roles = { OWNER: '所有者', ADMIN: '管理员', MEMBER: '成员' } as const

function Transfer({
  user,
  spaceId,
  spaceName,
  owner,
}: {
  user: AdminUserDetail
  spaceId: string
  spaceName: string
  owner: boolean
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const fieldId = useId()
  const [successor, setSuccessor] = useState('')
  const users = useQuery({
    queryKey: ['users', 'successors', user.id, spaceId],
    queryFn: () =>
      api<{ user: Profile; role: SpaceRole }[]>(`admin/users/${user.id}/successors/${spaceId}`),
    enabled: open,
  })
  const agents = user.agents.filter((a) => a.spaceId === spaceId)
  const selected = users.data?.some(({ user }) => user.id === successor) ? successor : ''
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <p className="truncate font-medium" title={spaceName}>
          {spaceName}
        </p>
        <p className="text-xs text-muted-foreground">
          {owner && t('空间所有权 · ')}
          {t('{{count}} 个智能体', { count: agents.length })}
        </p>
      </div>
      <ActionDialog
        trigger={t('交接')}
        size="sm"
        variant="outline"
        title={t('交接「{{spaceName}}」', { spaceName })}
        detail={t(
          '选择本空间内的其他正常成员。接任人需要轮换 Client 密钥后才能查看新密钥。已分发的密钥仍可调用，请及时轮换。',
        )}
        confirm={t('确认交接')}
        onOpen={() => setOpen(true)}
        onClose={() => {
          setOpen(false)
          setSuccessor('')
        }}
        canConfirm={!!selected}
        run={async (_, data) => {
          const ownership = data.has('ownership')
          const agentIds = data.getAll('agents')
          if (!ownership && !agentIds.length) throw new Error(t('请勾选要交接的资源'))
          await api(`admin/users/${user.id}/transfer/${spaceId}`, 'POST', {
            successor: data.get('successor'),
            ownership,
            agentIds,
          })
        }}
      >
        {users.error ? (
          <p role="alert">{users.error.message}</p>
        ) : !users.data ? (
          <FormLoading label={t('正在读取成员…')} fields={1} />
        ) : users.data.length ? (
          <div>
            <label htmlFor={fieldId}>{t('接任成员')}</label>
            <SelectField
              id={fieldId}
              name="successor"
              className="mt-2"
              placeholder={t('请选择成员')}
              value={selected}
              onValueChange={setSuccessor}
              required
            >
              {users.data.map(({ user: u, role }) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name} · {u.email}
                  {t('（{{role}}）', { role: t(roles[role]) })}
                </SelectItem>
              ))}
            </SelectField>
          </div>
        ) : (
          <p>{t('没有可选成员。请先邀请其他人加入空间，或由空间所有者在成员页转让所有权。')}</p>
        )}
        <fieldset className="mt-4 space-y-2">
          <legend className="mb-1">{t('交接内容')}</legend>
          {owner && (
            <label className="flex gap-2">
              <input type="checkbox" name="ownership" defaultChecked />
              {t('空间所有权（原所有者转为管理员）')}
            </label>
          )}
          {agents.map((a) => (
            <label key={a.id} className="flex gap-2 break-all">
              <input type="checkbox" name="agents" value={a.id} defaultChecked />
              {a.name}
            </label>
          ))}
        </fieldset>
      </ActionDialog>
    </div>
  )
}

export function Departure({ user, close }: { user: AdminUserDetail; close: () => void }) {
  const t = useT()
  const pending = user.memberships.filter(
    (m) => m.role === 'OWNER' || user.agents.some((a) => a.spaceId === m.spaceId),
  )
  return (
    <section className="space-y-3 rounded-xl border p-4 text-sm">
      <h3 className="font-medium">{t('资源交接与账号注销')}</h3>
      {pending.length > 0 ? (
        <>
          <p className="text-muted-foreground">{t('正式离开或删除账号前，请交接以下资源。')}</p>
          <div className="divide-y">
            {pending.map((m) => (
              <Transfer key={m.spaceId} {...m} user={user} owner={m.role === 'OWNER'} />
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="text-muted-foreground">
            {t('涉及 {{spaces}}、{{keys}}、{{sessions}}。空间通信与审计记录将保留。', {
              spaces: t('{{count}} 个空间', { count: user.spaceCount }),
              keys: t('{{count}} 把个人密钥', { count: user.keys.length }),
              sessions: t('{{count}} 个有效会话', { count: user.sessions.length }),
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            {(user.departedAt ? [true] : [false, true]).map((permanent) => {
              const title = permanent ? t('删除账号') : t('正式离开')
              return (
                <ActionDialog
                  key={title}
                  trigger={title}
                  title={title}
                  variant="outline"
                  size="sm"
                  danger
                  detail={t(
                    '{{value}}，清除空间成员关系、个人对话列表、待处理邀请、加入申请、会话和个人密钥。操作无法撤销。',
                    {
                      value: permanent
                        ? t('永久删除账号和登录资料')
                        : t('保留用户档案并永久停用账号'),
                    },
                  )}
                  confirm={t('确认{{title}}', { title })}
                  run={async (_, data) => {
                    const email = String(data.get('email')).trim().toLowerCase()
                    if (email !== user.email) throw new Error(t('请输入该账号的完整邮箱'))
                    await api(
                      'admin/users/' + user.id + (permanent ? '' : '/depart'),
                      permanent ? 'DELETE' : 'POST',
                      { email, reason: data.get('reason') },
                    )
                    close()
                  }}
                >
                  <label className="block break-all">
                    {t('输入 ')}
                    {user.email}
                    {t(' 确认')}
                    <input
                      className="field mt-2"
                      type="email"
                      name="email"
                      autoComplete="off"
                      required
                    />
                  </label>
                  <label className="mt-4 block">
                    {t('操作原因')}
                    <input
                      className="field mt-2"
                      name="reason"
                      autoComplete="off"
                      required
                      maxLength={500}
                    />
                  </label>
                </ActionDialog>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
