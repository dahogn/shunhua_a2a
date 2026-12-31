import { createHash } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import { previewCard, type Card } from '@shunhua/a2a'
import type { CardDifference, CardSnapshot, ChangePreview } from '@shunhua/contracts'
import stringify from 'fast-json-stable-stringify'

export type CardState = {
  card: Card
  cardUrl: string | null
  extendedRoute?: string
  restrictedSkills?: string[]
}

// 每次发布只存一份目录可见的能力摘要。调用按快照 ID 引用。
export function cardSnapshot({ card, restrictedSkills }: CardState): CardSnapshot {
  const hidden = new Set(restrictedSkills)
  return {
    skills: card.skills.filter((skill) => !hidden.has(skill.id)).map((skill) => skill.name),
    input: card.defaultInputModes,
    output: card.defaultOutputModes,
    streaming: !!card.capabilities.streaming,
  }
}

// 同一技能按 id 对齐。保留接口优先顺序，忽略对象键、标签、技能列表的排列。
function describe({ card: raw, cardUrl, restrictedSkills, extendedRoute }: CardState) {
  const { card, interfaces, schemes, forms } = previewCard(raw)
  const { streaming, extensions, ...capabilities } = card.capabilities
  const hidden = new Set(restrictedSkills)
  const skills = card.skills
    .map(({ tags, security, securityRequirements, ...skill }) => ({
      ...skill,
      tags: [...tags].sort(),
      auth: { security, securityRequirements },
      hidden: hidden.has(skill.id),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    name: card.name,
    version: card.version,
    description: card.description,
    metadata: [card.provider, card.documentationUrl, card.iconUrl],
    input: card.defaultInputModes,
    output: card.defaultOutputModes,
    streaming: !!streaming,
    capabilities: { ...capabilities, extended: card.supportsAuthenticatedExtendedCard },
    extensions: { extensions, forms },
    endpoint: { interfaces, cardUrl, extendedRoute },
    auth: { schemes, security: card.security, requirements: card.securityRequirements },
    skills,
  }
}

export function fingerprint(state: CardState) {
  return createHash('sha256')
    .update(stringify(describe(state)))
    .digest('hex')
}

// 上游地址、认证、描述、示例和扩展只标注字段，避免历史记录成为第二份私有卡片。
export function compareCards(previous: CardState, next: CardState): ChangePreview {
  const a = describe(previous)
  const b = describe(next)
  const differences: CardDifference[] = []
  let risky = false
  function add(item: CardDifference, impact = false) {
    differences.push(item)
    if (impact) risky = true
  }
  function formats(field: 'input' | 'output', from?: string[], to?: string[], skill?: string) {
    if (equal(from, to)) return
    add({ field, skill, before: from?.join(', '), after: to?.join(', ') }, true)
  }
  for (const field of ['name', 'version'] as const) {
    if (a[field] !== b[field]) add({ field, before: a[field], after: b[field] })
  }
  for (const field of [
    'description',
    'metadata',
    'auth',
    'capabilities',
    'extensions',
    'endpoint',
  ] as const) {
    if (!equal(a[field], b[field])) add({ field }, field !== 'description' && field !== 'metadata')
  }
  formats('input', a.input, b.input)
  formats('output', a.output, b.output)
  if (a.streaming !== b.streaming)
    add(
      { field: 'streaming', before: String(a.streaming), after: String(b.streaming) },
      !b.streaming,
    )

  const remaining = new Map(a.skills.map((s) => [s.id, s]))
  for (const current of b.skills) {
    const old = remaining.get(current.id)
    remaining.delete(current.id)
    if (equal(old, current)) continue
    if (old?.hidden || current.hidden) {
      if (!differences.some((d) => d.field === 'auth')) add({ field: 'auth' }, true)
      continue
    }
    const skill = current.name
    if (!old) {
      add({ field: 'skillAdded', skill })
      continue
    }
    formats('input', old.inputModes, current.inputModes, skill)
    formats('output', old.outputModes, current.outputModes, skill)
    if (!equal(old.auth, current.auth)) add({ field: 'auth', skill }, true)
    if (old.name !== skill) add({ field: 'skillChanged', skill, before: old.name, after: skill })
    if (old.description !== current.description) add({ field: 'description', skill })
    if (!equal(old.tags, current.tags) || !equal(old.examples, current.examples))
      add({ field: 'metadata', skill })
  }
  for (const removed of remaining.values()) {
    if (!removed.hidden) add({ field: 'skillRemoved', skill: removed.name }, true)
    else if (!differences.some((d) => d.field === 'auth')) add({ field: 'auth' }, true)
  }
  return { version: b.version, previousVersion: a.version, risky, differences }
}
