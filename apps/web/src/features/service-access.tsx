import { useT } from '@/i18n'
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { AccessRule, AccessSettings } from '@shunhua/contracts'
import { ActionDialog } from '@/components/action-dialog'
import { FormLoading } from '@/components/loading'
import { Button } from '@/components/ui/button'
import { SelectField, SelectItem } from '@/components/ui/select'
import { api } from '@/lib/api'

const permissions = [
  ['discover', '发现服务'],
  ['invoke', '发起调用'],
  ['observe', '查看调用关系'],
  ['readBody', '阅读正文'],
] as const

export function ServiceAccess({ path, name }: { path: string; name: string }) {
  const t = useT()
  const load = useMutation({ mutationFn: () => api<AccessSettings>(path), gcTime: 0 })
  const [draft, edit] = useState<AccessRule[]>()
  const settings = load.data
  const rules = draft ?? settings?.rules ?? []
  const subjects = settings?.subjects ?? []
  const names = new Map(
    subjects.map(({ caller, name }) => [
      caller,
      (caller.startsWith('agent:') ? t('智能体 · ') : t('成员 · ')) + name,
    ]),
  )
  const assigned = new Set(rules.map((r) => r.caller))
  const available = subjects.filter((s) => !assigned.has(s.caller))
  function add(caller: string) {
    const { discover, invoke, observe, readBody } = rules[0]
    const member = caller.startsWith('user:')
    edit([
      ...rules,
      { caller, discover, invoke, observe: member && observe, readBody: member && readBody },
    ])
  }

  return (
    <ActionDialog
      trigger={t('访问权限')}
      title={t('访问权限')}
      detail={t(
        '「{{name}}」的默认权限适用于空间内所有身份。单独设置后，该身份只使用自己的规则。观测权限适用于历史和新调用。',
        { name },
      )}
      confirm={t('保存权限')}
      variant="outline"
      size="sm"
      wide
      onOpen={() => load.mutate()}
      onClose={() => {
        load.reset()
        edit(undefined)
      }}
      canConfirm={!!draft && !!settings}
      run={async () => {
        if (!settings || !draft) return false
        await api(path, 'PUT', { revision: settings.revision, rules: draft })
      }}
    >
      {load.error && <p role="alert">{load.error.message}</p>}
      {load.isPending && <FormLoading label={t('正在读取访问权限…')} fields={2} />}
      {settings && (
        <div className="space-y-3">
          <p className="text-xs leading-5 text-muted-foreground">
            {t(
              '发现服务允许读取目录和网关卡片。已知地址的调用方仍需调用权限。只有成员能查看调用关系和正文。',
            )}
          </p>
          {rules.map((rule) => {
            const { caller } = rule
            const label = caller === '*' ? t('默认权限') : (names.get(caller) ?? caller)
            return (
              <fieldset
                key={caller}
                aria-label={label}
                className="min-w-0 rounded-xl border px-4 py-3"
              >
                <div className="mb-3 flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium break-all">{label}</p>
                    {caller !== '*' && (
                      <p className="select-all font-mono text-xs break-all text-muted-foreground">
                        {caller}
                      </p>
                    )}
                  </div>
                  {caller !== '*' && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => edit(rules.filter((r) => r !== rule))}
                    >
                      {t('恢复默认')}
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-y-3 sm:grid-cols-[1fr_1fr_1.25fr_1fr]">
                  {permissions.map(([key, title]) => {
                    if (caller.startsWith('agent:') && (key === 'observe' || key === 'readBody'))
                      return null
                    return (
                      <label
                        key={key}
                        className="flex items-center gap-2 has-disabled:text-muted-foreground"
                      >
                        <input
                          className="size-4 accent-primary"
                          type="checkbox"
                          checked={rule[key]}
                          disabled={key === 'readBody' && !rule.observe}
                          onChange={(e) => {
                            const next = { ...rule, [key]: e.target.checked }
                            if (!next.observe) next.readBody = false
                            edit(rules.map((r) => (r === rule ? next : r)))
                          }}
                        />
                        {t(title)}
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            )
          })}
          {available.length > 0 && (
            <SelectField
              aria-label={t('添加单独规则')}
              placeholder={t('为成员或智能体单独设置…')}
              value=""
              onValueChange={add}
            >
              {available.map(({ caller }) => (
                <SelectItem key={caller} value={caller}>
                  {names.get(caller)} · {caller.slice(-8)}
                </SelectItem>
              ))}
            </SelectField>
          )}
        </div>
      )}
    </ActionDialog>
  )
}
