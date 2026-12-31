import { useT } from '@/i18n'
import { useState } from 'react'
import { FormLoading } from '@/components/loading'
import { useMutation } from '@tanstack/react-query'
import { formFor, jsonModes, type FormSettings } from '@shunhua/contracts'
import { ActionDialog } from '@/components/action-dialog'
import { JsonEditor } from '@/components/json/json-editor'
import { SelectField, SelectItem } from '@/components/ui/select'
import { api } from '@/lib/api'

function SchemaEditor({ initial, declared }: { initial: string; declared: boolean }) {
  const t = useT()
  const [value, setValue] = useState(initial)
  return (
    <>
      <input type="hidden" name="value" value={value} />
      <JsonEditor
        value={value}
        label={t('输入 JSON Schema')}
        onChange={setValue}
        disabled={declared}
      />
    </>
  )
}

export function ConfigureForms({ path }: { path: string }) {
  const t = useT()
  const [selected, setSelected] = useState('')
  const [format, setFormat] = useState('')
  const load = useMutation({ mutationFn: () => api<FormSettings>(path), gcTime: 0 })
  const settings = load.data
  const skill = settings?.skills.find((s) => s.id === selected) ?? settings?.skills[0]
  const modes = jsonModes(
    skill?.inputModes?.length ? skill.inputModes : (settings?.defaultInputModes ?? []),
  )
  const mediaType = format || modes[0] || 'application/json'
  const form = formFor(settings?.forms ?? [], skill?.id, mediaType, modes.length > 0)
  const declared = !!form && form.skillId === undefined

  return (
    <ActionDialog
      trigger={t('试用表单')}
      title={t('试用表单')}
      detail={t('按上游文档补充字段。定义对空间成员可见，请勿填写密钥或私有数据。')}
      confirm={t('保存表单')}
      variant="outline"
      size="sm"
      wide
      onOpen={() => {
        setSelected('')
        setFormat('')
        load.mutate()
      }}
      onClose={load.reset}
      canConfirm={!!skill && !declared}
      run={async (value) => {
        if (!settings || !skill) return
        let schema
        try {
          schema = value ? JSON.parse(value) : null
        } catch {
          throw new Error(t('JSON 格式有误，请检查引号、逗号和括号。'))
        }
        if (!schema && value) throw new Error(t('请填写对象 Schema'))
        await api(path, 'PUT', {
          skillId: skill.id,
          mediaType,
          schema,
          syncedAt: settings.syncedAt,
        })
      }}
    >
      {load.error && <p role="alert">{load.error.message}</p>}
      {load.isPending && <FormLoading label={t('正在读取技能…')} fields={2} />}
      {settings && !skill && <p>{t('卡片未声明技能。')}</p>}
      {skill && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <SelectField
              aria-label={t('配置技能')}
              className="min-w-0 flex-1"
              value={skill.id}
              onValueChange={(id) => {
                setSelected(id)
                setFormat('')
              }}
            >
              {settings?.skills.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name} · {s.id}
                </SelectItem>
              ))}
            </SelectField>
            {modes.length > 1 ? (
              <SelectField
                aria-label={t('表单格式')}
                className="min-w-0 flex-1"
                value={mediaType}
                onValueChange={setFormat}
              >
                {modes.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectField>
            ) : (
              <code className="self-center break-all text-xs">{mediaType}</code>
            )}
          </div>
          {!modes.length && (
            <p className="text-amber-700 dark:text-amber-400">
              {t('卡片未列出 JSON 输入，请先确认该技能接受 application/json。')}
            </p>
          )}
          <p className="text-muted-foreground">
            {declared ? t('智能体声明（只读）') : t('注册者补充')}
          </p>
          <SchemaEditor
            key={JSON.stringify([skill.id, mediaType])}
            initial={form ? JSON.stringify(form.schema, null, 2) : ''}
            declared={declared}
          />
          {!declared && (
            <p className="text-xs leading-5 text-muted-foreground">
              {t('使用对象和明确类型的字段，支持必填、枚举、长度和数值范围。')}
              {form && t('清空后保存可移除补充定义。')}
            </p>
          )}
        </div>
      )}
    </ActionDialog>
  )
}
