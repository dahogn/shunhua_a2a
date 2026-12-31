import { BadRequestException, ConflictException } from '@nestjs/common'
import { declaredForms, inputSchema, type Card, type InputForm } from '@shunhua/a2a'
import { editInputForm, jsonModes, type FormSettings } from '@shunhua/contracts'
import type { Prisma } from './generated/prisma/client.js'

// 文本技能也可以由负责人按文档显式补充 application/json。
function canSupplement(card: Card, id: string, mode: string, declared: InputForm[]) {
  const skill = card.skills.find((s) => s.id === id)
  if (!skill) return false
  const modes = jsonModes(skill.inputModes?.length ? skill.inputModes : card.defaultInputModes)
  if (!modes.length) return mode === 'application/json'
  return modes.includes(mode) && !declared.some((form) => form.mediaType === mode)
}

export function supplements(card: Card, saved: Prisma.JsonValue, declared = declaredForms(card)) {
  return (saved as InputForm[]).filter(
    ({ skillId, mediaType }) =>
      skillId !== undefined && canSupplement(card, skillId, mediaType, declared),
  )
}

type Snapshot = { card: Prisma.JsonValue; inputForms: Prisma.JsonValue; syncedAt: Date | null }
export function formSettings(row: Snapshot): FormSettings {
  if (!row.card || !row.syncedAt) throw new ConflictException('请先同步 Server')
  const card = row.card as Card
  const declared = declaredForms(card)
  return {
    syncedAt: row.syncedAt.toISOString(),
    defaultInputModes: card.defaultInputModes,
    skills: card.skills.map(({ id, name, inputModes }) => ({ id, name, inputModes })),
    forms: [...declared, ...supplements(card, row.inputForms, declared)],
  }
}

export function updateForms(row: Snapshot, body: unknown) {
  const change = editInputForm.safeParse(body)
  if (!change.success) throw new BadRequestException('表单配置无效')
  const { skillId, mediaType, syncedAt, schema } = change.data
  if (!row.card || row.syncedAt?.toISOString() !== syncedAt)
    throw new ConflictException('卡片已变更，请重新打开表单配置')
  const card = row.card as Card
  const declared = declaredForms(card)
  if (!canSupplement(card, skillId, mediaType, declared))
    throw new ConflictException('请选择已有技能中缺少定义的输入格式')
  const forms = supplements(card, row.inputForms, declared).filter(
    (form) => form.skillId !== skillId || form.mediaType !== mediaType,
  )
  if (schema !== null) {
    const valid = inputSchema(schema)
    if (!valid)
      throw new BadRequestException(
        '请提供有效的对象 Schema 和明确的字段类型，检查必填项及不支持的关键字',
      )
    forms.push({ skillId, mediaType, schema: valid })
  }
  return forms
}
