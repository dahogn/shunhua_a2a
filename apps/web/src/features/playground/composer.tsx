import { LocalizedError, useT } from '@/i18n'
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Braces, Paperclip, Upload, X } from 'lucide-react'
import type { Part } from '@a2a-js/sdk'
import type { AgentDetail } from '@shunhua/contracts'
import { InlineAttachment } from '@/components/ai-elements/attachments'
import { isPreviewable } from '@/components/a2a/content'
import {
  PromptInputButton,
  PromptInputTextarea,
  PromptInputTools,
  PromptSubmit,
  promptBox,
} from '@/components/ai-elements/prompt-input'
import { JsonEditor } from '@/components/json/json-editor'
import { JsonLoading } from '@/components/json/loading'
import { SelectField, SelectItem } from '@/components/ui/select'
import type { EmbeddedChat } from './history'
import { useRefreshDelayed } from '../refresh-status'
import { Examples } from './examples'
import {
  buildParts,
  checkFiles,
  compatible,
  loadSchemaForm,
  parseData,
  resolveCapabilities,
  type Template,
} from './inputs'
import {
  applyExample,
  dataValue,
  emptyDraft,
  retainDraft,
  type DataDraft,
  type Draft,
  type Example,
} from './draft'

type Props = Pick<AgentDetail, 'card' | 'forms'> & {
  embedded?: EmbeddedChat
  example?: Example
  choose: (skillId: string, text: string) => void
  options?: ReactNode
  mode: 'ready' | 'continue' | 'waiting' | 'unknown'
  send: (parts: Part[], restoreDraft: () => void) => void
}

function useSchemaForm(enabled: boolean) {
  return useQuery({
    queryKey: ['schema-form'],
    queryFn: loadSchemaForm,
    enabled,
    staleTime: Infinity,
  })
}

export function Composer({ card, forms, embedded, example, choose, options, mode, send }: Props) {
  const t = useT()
  const modes = useMemo(() => resolveCapabilities(card, forms), [card, forms])
  const revision = useMemo(() => JSON.stringify(modes.groups), [modes])
  const [previous, setPrevious] = useState(modes)
  const [applied, setApplied] = useState<Example>()
  const [draft, setDraft] = useState(() => {
    const initial = emptyDraft(modes)
    if (initial.textType && embedded?.initialText) initial.text = embedded.initialText
    return initial
  })
  const [error, setError] = useState<Error>()
  const [reading, setReading] = useState(false)
  const composer = useRef<HTMLFormElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const needsInput = mode === 'continue'
  const disabled = mode === 'waiting' || mode === 'unknown' || reading
  const { files, text, textType } = draft
  const template = modes.templates.find((t) => t.id === draft.active)
  const schema = useSchemaForm(!!template?.form)
  const json = dataValue(draft, template)
  const structured = draft.active !== undefined
  const delayed = useRefreshDelayed()
  // 字段首次挂载时才会写入模板默认值。按钮和回车必须等待同一份草稿就绪。
  const canSend =
    !delayed &&
    !disabled &&
    (!template?.form || !!schema.data) &&
    (structured || !!files.length || !!text.trim())
  const fileOnly = !textType && !structured && !!modes.files.length
  const matches = compatible(
    modes,
    text.trim() ? textType : undefined,
    json.trim() ? template : undefined,
    files,
  )

  const latestDraft = useRef<Draft | undefined>(draft)
  useLayoutEffect(() => {
    latestDraft.current = delayed ? undefined : draft
  }, [draft, delayed])

  useLayoutEffect(() => {
    if (!example || !composer.current) return
    const text = composer.current.querySelector('textarea[name="message"]')
    if (text instanceof HTMLTextAreaElement && text.value === example.text) text.focus()
    else {
      const field =
        composer.current.querySelector<HTMLElement>(
          '[role="textbox"], .input-schema input, .input-schema select, .input-schema textarea',
        ) ?? composer.current
      field.focus()
    }
  }, [example])

  // 每次点击示例仅填入一次。刷新能力时保留仍可发送的草稿。
  if (previous !== modes) {
    setPrevious(modes)
    setDraft(retainDraft(draft, previous, modes))
    setError(undefined)
  } else if (example !== applied) {
    setApplied(example)
    if (example) {
      setDraft(applyExample(draft, modes, example))
      setError(undefined)
    }
  }

  function update(patch: Partial<Draft>) {
    setDraft({ ...draft, ...patch })
    setError(undefined)
  }

  function attach(added: File[]) {
    if (disabled || !modes.files.length) return
    try {
      const next = [...files, ...added]
      checkFiles(next, modes.files)
      update({ files: next })
    } catch (e) {
      setError(e instanceof Error ? e : new LocalizedError('文件读取失败，请重新选择。'))
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSend) return
    const form = event.currentTarget
    // 读取文件时仍可从欢迎区选择其他示例。旧提交不能发送或覆盖新草稿。
    const current = () => form.isConnected && latestDraft.current === draft
    setReading(true)
    setError(undefined)
    try {
      const parts = await buildParts({
        text,
        textType,
        json,
        template,
        files,
        modes: modes.files,
      })
      if (!current()) return
      send(parts, () => {
        // 切换会话或服务收回输入模板后，旧表单的草稿随之释放。
        if (form.isConnected) setDraft(draft)
      })
      setDraft(emptyDraft(modes))
    } catch (e) {
      if (current())
        setError(e instanceof Error ? e : new LocalizedError('文件读取失败，请重新选择。'))
    } finally {
      setReading(false)
    }
  }

  return (
    <form
      key={revision}
      ref={composer}
      tabIndex={-1}
      noValidate
      onSubmit={submit}
      onFocusCapture={(event) => {
        if (error && event.target.closest('[role="textbox"],input,textarea')) setError(undefined)
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = disabled || !modes.files.length ? 'none' : 'copy'
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        attach(Array.from(e.dataTransfer.files))
      }}
      className={promptBox}
    >
      <div className="space-y-2 overflow-auto overscroll-contain">
        {structured && (
          <div className="space-y-1 border-b pb-2">
            <div className="flex flex-wrap items-center gap-1">
              {modes.templates.length > 1 ? (
                <SelectField
                  compact
                  aria-label={t('JSON 格式')}
                  placeholder={t('选择输入模板')}
                  value={draft.active ?? ''}
                  disabled={disabled}
                  onValueChange={(active) => update({ active })}
                >
                  {modes.templates.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectField>
              ) : (
                <span className="truncate px-1 text-xs text-muted-foreground">
                  {template?.label}
                </span>
              )}
              {(textType || !!modes.files.length) && (
                <PromptInputButton
                  className="ms-auto size-7 p-0"
                  aria-label={t('移除 JSON')}
                  disabled={disabled}
                  onClick={() => {
                    const data = { ...draft.data }
                    if (template) delete data[template.id]
                    update({ active: undefined, data })
                  }}
                >
                  <X />
                </PromptInputButton>
              )}
            </div>
            {template && (
              <StructuredInput
                key={template.id}
                template={template}
                schema={schema}
                item={draft.data[template.id]}
                disabled={disabled}
                change={(item) => update({ data: { ...draft.data, [template.id]: item } })}
                fail={setError}
              />
            )}
          </div>
        )}
        {fileOnly && !files.length && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => picker.current?.click()}
            className="flex w-full flex-col items-center gap-1 rounded-lg border border-dashed py-4 text-muted-foreground hover:bg-muted"
          >
            <Upload className="size-5" />
            {t('拖入文件或点击选择')}
            <span className="max-w-full truncate px-2 text-xs">{modes.files.join(t('、'))}</span>
          </button>
        )}
        {!!files.length && (
          <div className="flex flex-wrap gap-1.5">
            {files.map((file, i) => (
              <InlineAttachment
                key={i}
                file={file}
                preview={isPreviewable(file.type)}
                disabled={disabled}
                onRemove={() => update({ files: files.filter((_, j) => i !== j) })}
              />
            ))}
          </div>
        )}
      </div>
      {textType && (
        <PromptInputTextarea
          className={structured ? 'min-h-8 max-h-[10dvh] shrink-0' : 'min-h-10 shrink-0'}
          aria-label={t('消息')}
          title={t('Enter 发送，Shift + Enter 换行')}
          autoFocus={!embedded}
          rows={1}
          value={text}
          readOnly={disabled}
          addFiles={modes.files.length && !disabled ? attach : undefined}
          onChange={(e) => update({ text: e.target.value })}
          placeholder={
            mode === 'unknown'
              ? t('请先核实执行结果')
              : mode === 'waiting'
                ? t('等待任务结果…')
                : needsInput
                  ? t('补充信息，继续当前任务…')
                  : t('输入消息…')
          }
        />
      )}
      {error ? (
        <p role="alert" className="max-h-16 overflow-auto px-1 text-sm break-all text-destructive">
          {error.message}
        </p>
      ) : (
        !matches && (
          <p role="status" className="px-1 text-xs text-amber-700 dark:text-amber-400">
            {t('卡片未声明可同时处理这些格式，发送后由智能体判断。')}
          </p>
        )
      )}
      <div className="flex items-end justify-between gap-1">
        <PromptInputTools>
          {embedded?.picker(card.name, text, disabled)}
          <Examples
            anchor={composer}
            card={card}
            choose={choose}
            groups={disabled ? undefined : modes.groups}
          />
          {options}
          {modes.text.length > 1 && (
            <SelectField
              compact
              aria-label={t('消息格式')}
              value={textType ?? ''}
              disabled={disabled}
              onValueChange={(textType) => update({ textType })}
            >
              {modes.text.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectField>
          )}
          {!!modes.files.length && (
            <>
              <input
                type="file"
                multiple
                hidden
                aria-label={t('选择文件')}
                ref={picker}
                accept={
                  modes.files.includes('*/*') || modes.files.includes('application/octet-stream')
                    ? undefined
                    : modes.files.join(',')
                }
                disabled={disabled}
                onChange={(e) => {
                  attach(Array.from(e.target.files ?? []))
                  e.target.value = ''
                }}
              />
              <PromptInputButton
                title={t('可拖入文件 · ') + modes.files.join(t('、'))}
                aria-label={t('添加文件')}
                className="text-muted-foreground"
                disabled={disabled}
                onClick={() => picker.current?.click()}
              >
                <Paperclip /> <span className="hidden @xl/chat:inline">{t('添加文件')}</span>
              </PromptInputButton>
            </>
          )}
          {!structured && !!modes.templates.length && (
            <PromptInputButton
              title={t('添加 JSON')}
              aria-label={t('添加 JSON')}
              className="text-muted-foreground"
              disabled={disabled}
              onClick={() => update({ active: modes.defaultTemplate })}
            >
              <Braces />
              <span className={embedded ? 'sr-only @lg/chat:not-sr-only' : undefined}>
                {t('添加 JSON')}
              </span>
            </PromptInputButton>
          )}
        </PromptInputTools>
        <PromptSubmit
          disabled={!canSend}
          reading={reading}
          compact={!!embedded && !needsInput}
          action={needsInput ? t('继续任务') : undefined}
        />
      </div>
    </form>
  )
}

function StructuredInput({
  template,
  schema,
  item,
  disabled,
  change,
  fail,
}: {
  template: Template
  schema: ReturnType<typeof useSchemaForm>
  item?: DataDraft
  disabled: boolean
  change: (item: DataDraft) => void
  fail: (error: Error) => void
}) {
  const t = useT()
  const definition = template.form
  const raw = !definition || !!(item && 'raw' in item)
  const fields = item && 'fields' in item ? item.fields : {}
  const value = item && 'raw' in item ? item.raw : ''

  if (definition && !schema.data)
    return schema.isError ? (
      <PromptInputButton onClick={() => void schema.refetch()}>
        {t('表单加载失败，请重试。')}
      </PromptInputButton>
    ) : (
      <JsonLoading label="JSON" />
    )

  function toggle() {
    if (!raw)
      return change({ raw: Object.keys(fields).length ? JSON.stringify(fields, null, 2) : '' })
    try {
      const data = value.trim() ? parseData(value) : {}
      if (!data || typeof data !== 'object' || Array.isArray(data))
        return fail(new LocalizedError('请填写 JSON 对象后切换到表单。'))
      change({ fields: data as Record<string, unknown> })
    } catch (e) {
      fail(e instanceof Error ? e : new LocalizedError('请填写 JSON 对象后切换到表单。'))
    }
  }

  return (
    <>
      {definition && (
        <div className="flex flex-wrap items-center justify-between gap-1 px-1 text-xs text-muted-foreground">
          <span>
            {definition.skillId === undefined ? t('智能体声明') : t('注册者补充')} · JSON Schema
          </span>
          <PromptInputButton onClick={toggle} disabled={disabled}>
            {raw ? t('切换到表单') : t('编辑 JSON')}
          </PromptInputButton>
        </div>
      )}
      {definition && !raw && schema.data ? (
        <schema.data.SchemaForm
          schema={definition.schema}
          data={fields}
          disabled={disabled}
          change={(fields) => change({ fields })}
        />
      ) : (
        <JsonEditor value={value} onChange={(raw) => change({ raw })} disabled={disabled} />
      )}
    </>
  )
}
