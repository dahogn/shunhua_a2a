import { translate } from '../../i18n'
import type { AgentDetail } from '@shunhua/contracts'
import type { TextPart } from '../gateway-commands'
import { acceptedFileType, resolveCapabilities, type Template } from './inputs'

type Modes = ReturnType<typeof resolveCapabilities>
export type Example = { skillId: string; text: string }
export type DataDraft = { raw: string } | { fields: Record<string, unknown> }

export type Draft = {
  text: string
  textType?: string
  files: File[]
  active?: string
  data: Record<string, DataDraft>
}

export function emptyDraft(modes: Modes): Draft {
  return {
    text: '',
    textType: modes.text[0],
    files: [],
    data: {},
    active: !modes.text.length && !modes.files.length ? modes.defaultTemplate : undefined,
  }
}

// 卡片同步可能收回某个模板，其他格式的草稿仍可继续使用。
export function retainDraft(draft: Draft, previous: Modes, modes: Modes): Draft {
  const retained = modes.templates.filter((t) =>
    previous.templates.some(
      (old) => old.id === t.id && JSON.stringify(old.form) === JSON.stringify(t.form),
    ),
  )
  const textAllowed = draft.textType && modes.text.includes(draft.textType)
  return {
    text: textAllowed ? draft.text : '',
    textType: textAllowed ? draft.textType : modes.text[0],
    files: draft.files.filter((file) => acceptedFileType(file, modes.files)),
    active: retained.some((t) => t.id === draft.active) ? draft.active : emptyDraft(modes).active,
    data: Object.fromEntries(
      retained.filter((t) => draft.data[t.id]).map((t) => [t.id, draft.data[t.id]]),
    ),
  }
}

export function applyExample(draft: Draft, modes: Modes, example: Example): Draft {
  const group = modes.groups.find((g) => g.skillId === example.skillId)
  if (!group) return draft
  const template =
    group.templates.find((t) => t.form?.preferredFor === example.skillId) ??
    group.templates.find((t) => t.form) ??
    group.templates[0]
  if (template && (!group.text.length || /^\s*[[{]/.test(example.text))) {
    try {
      JSON.parse(example.text)
      return {
        ...draft,
        active: template.id,
        data: { ...draft.data, [template.id]: { raw: example.text } },
      }
    } catch {
      // 纯结构化服务的示例可能只是场景描述，此时只展示适用模板。
      if (!group.text.length) return { ...draft, active: template.id }
    }
  }
  return group.text.length ? { ...draft, text: example.text, textType: group.text[0] } : draft
}

type TextExample = { skillId: string; label: string; part: TextPart }

export function textExamples(
  card: AgentDetail['card'],
  forms: AgentDetail['forms'],
): TextExample[] {
  const modes = resolveCapabilities(card, forms)
  if (!modes.text.length) return []
  const options: TextExample[] = []
  const draft = emptyDraft(modes)
  for (const skill of card.skills) {
    const examples = skill.examples ?? []
    for (const [index, text] of examples.entries()) {
      if (!text.trim()) continue
      const example = applyExample(draft, modes, { skillId: skill.id, text })
      if (example.text && example.textType)
        options.push({
          skillId: skill.id,
          label: skill.name + (examples.length > 1 ? ' · ' + (index + 1) : ''),
          part: { text, mediaType: example.textType },
        })
    }
  }
  return options.length
    ? options
    : [
        {
          skillId: '',
          label: translate('文本示例'),
          part: { text: translate('你好'), mediaType: modes.text[0] },
        },
      ]
}

export function dataValue(draft: Draft, template?: Template): string {
  if (!template) return ''
  const item = draft.data[template.id]
  if (item && 'raw' in item && item.raw.trim()) return item.raw
  if (!template.form) return ''
  const value = item && 'fields' in item ? JSON.stringify(item.fields) : '{}'
  return value === '{}' && (draft.text.trim() || draft.files.length) ? '' : value
}
