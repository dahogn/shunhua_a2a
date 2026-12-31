import { LocalizedError, translate } from '../../i18n'
import { Part } from '@a2a-js/sdk'
import {
  rpcBodyLimit,
  formFor,
  isJson,
  jsonModes,
  mediaType,
  type AgentDetail,
  type InputForm,
} from '@shunhua/contracts'

type Card = AgentDetail['card']
export type Template = {
  id: string
  mediaType: string
  label: string
  form?: InputForm
}

function skillInputs(card: Card, definitions: InputForm[], skill?: Card['skills'][number]) {
  const declared = skill?.inputModes?.length ? skill.inputModes : card.defaultInputModes
  const modes = [...new Set(declared.map(mediaType).filter(Boolean))]
  const json = jsonModes(declared)
  const supplement = !json.length && formFor(definitions, skill?.id, 'application/json', false)
  if (supplement) json.push(supplement.mediaType)
  const templates = json.map((mode): Template => {
    const form = formFor(definitions, skill?.id, mode, !supplement)
    const scoped = form?.skillId !== undefined
    return {
      id: scoped ? form.skillId + ':' + mode : mode,
      mediaType: mode,
      label: scoped ? skill!.name + ' · ' + mode : mode,
      form,
    }
  })
  const text = modes.filter((m) => m.startsWith('text/') && !isJson(m) && m !== 'text/*')
  if (modes.includes('*/*') || modes.includes('text/*') || !modes.length) text.unshift('text/plain')
  const files = modes.filter((m) => !isJson(m) && m !== 'text/plain' && m !== 'text/markdown')
  return { skillId: skill?.id, text, files, templates }
}

// 同一媒体类型的智能体定义可共享，注册者模板必须保留所属技能。
export function resolveCapabilities(card: Card, forms: InputForm[] = []) {
  const groups = card.skills.length
    ? card.skills.map((skill) => skillInputs(card, forms, skill))
    : [skillInputs(card, forms)]
  const byId = new Map(groups.flatMap((g) => g.templates.map((t) => [t.id, t] as const)))
  const templates = [...byId.values()].sort(
    (a, b) => Number(!!b.form?.preferredFor) - Number(!!a.form?.preferredFor),
  )
  const first = templates[0]
  // 同一媒体类型有多个专属模板时，优先使用通用入口，否则让用户显式选择。
  const ambiguous = first && templates.some((t) => t !== first && t.mediaType === first.mediaType)
  return {
    groups,
    text: [...new Set(groups.flatMap((g) => g.text))],
    files: [...new Set(groups.flatMap((g) => g.files))],
    templates,
    defaultTemplate: ambiguous ? (byId.get(first.mediaType)?.id ?? '') : first?.id,
  }
}

export function acceptedFileType(file: File, modes: string[]) {
  const type = mediaType(file.type || 'application/octet-stream')
  if (modes.some((m) => m === type || m === '*/*' || m === type.split('/')[0] + '/*')) return type
  if (modes.includes('application/octet-stream')) return 'application/octet-stream'
}

function fileType(file: File, modes: string[]) {
  const accepted = acceptedFileType(file, modes)
  if (accepted) return accepted
  throw new LocalizedError(() =>
    translate('{{name}} 的格式不匹配，请选择 {{formats}}', {
      name: file.name,
      formats: modes.join(translate('、')),
    }),
  )
}

export const tooLarge = '编码后请求超过 8 MiB，请缩短内容或减少附件。'

export function compatible(
  modes: ReturnType<typeof resolveCapabilities>,
  textType: string | undefined,
  template: Template | undefined,
  files: File[],
) {
  return modes.groups.some(
    (group) =>
      (!textType ||
        group.text.includes(textType) ||
        group.files.includes('text/*') ||
        group.files.includes('*/*')) &&
      (!template || group.templates.some((t) => t.id === template.id)) &&
      files.every(
        (file) => acceptedFileType(file, group.files) === acceptedFileType(file, modes.files),
      ),
  )
}

export function checkFiles(files: File[], modes: string[]) {
  let size = 0
  for (const file of files) {
    fileType(file, modes)
    size += 4 * Math.ceil(file.size / 3)
    if (size > rpcBodyLimit) throw new LocalizedError(tooLarge)
  }
}

export function parseData(value: string): unknown {
  let data
  try {
    data = JSON.parse(value)
  } catch {
    throw new LocalizedError('JSON 格式有误，请检查引号、逗号和括号。')
  }
  if (data === null) throw new LocalizedError('当前服务网关无法发送单独的 null 值。')
  return data
}

export const loadSchemaForm = () =>
  import('../../components/a2a/schema-form').catch(() => {
    throw new LocalizedError('表单加载失败，请重试。')
  })

export async function buildParts({
  text,
  textType,
  json,
  template,
  files,
  modes,
}: {
  text: string
  textType?: string
  json?: string
  template?: Template
  files: File[]
  modes: string[]
}) {
  const parts: Part[] = []
  if (textType && text.trim()) parts.push(Part.fromJSON({ text, mediaType: textType }))
  if (template && json?.trim()) {
    const data = parseData(json)
    // 示例和手写 JSON 可以绕过表单界面，发送前同样等待模板校验。
    if (template.form) {
      const { validateData } = await loadSchemaForm()
      validateData(template.form.schema, data)
    }
    parts.push(Part.fromJSON({ data, mediaType: template.mediaType }))
  }
  for (const file of files) {
    const part = Part.fromJSON({ filename: file.name, mediaType: fileType(file, modes) })
    part.content = { $case: 'raw', value: Buffer.from(await file.arrayBuffer()) }
    parts.push(part)
  }
  if (!parts.length) throw new LocalizedError('请先添加要发送的内容。')
  return parts
}
