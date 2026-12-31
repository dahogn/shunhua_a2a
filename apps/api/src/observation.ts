import type { EventKind } from '@shunhua/contracts'
import type { Prisma } from './generated/prisma/client.js'

/** 收尾可能包含流式背压处理和事务提交。超出宽限仍未收到确认时只标记失联。 */
export const finalizationGraceMs = 30_000

// 在共享观测视图的读取边界处理，保留个人会话恢复所需的原始协议内容。
const secret =
  /^(?:authorization|proxyAuthorization|(?:set)?cookie|(?:x)?apiKey|(?:access|refresh|id|auth|bearer)?token|password|passwd|session(?:id|token)?|clientSecret|secret(?:key)?|privateKey|credentials?)$/i
const sensitive = (key: string) => secret.test(key.replace(/[-_\s]/g, ''))
const hidden = '[已隐藏]'
export function maskText(value: string) {
  return value
    .replace(/\bshl_[A-Za-z0-9+/]{40,128}={0,2}/g, hidden)
    .replace(/\b(?:Bearer|Basic)\s+[^\s"',;]+/gi, hidden)
    .replace(
      /\b(?:shu_(?:user|agent)_|sh[cpt]_|sk-)[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
      hidden,
    )
    .replace(
      /((?:authorization|cookie|(?:x[-_])?api[-_]?key|(?:access|refresh|id|auth)?[-_]?token|password|passwd|session[-_]?id|(?:client[-_]?)?secret)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;]+)/gi,
      '$1' + hidden,
    )
}

export function maskPayload(value: unknown): unknown {
  if (typeof value === 'string') return maskText(value)
  if (Array.isArray(value)) return value.map(maskPayload)
  if (!value || typeof value !== 'object') return value
  const name = 'name' in value ? value.name : undefined
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      sensitive(key) || (key === 'value' && typeof name === 'string' && sensitive(name))
        ? hidden
        : maskPayload(item),
    ]),
  )
}

// PostgreSQL 的 text 和 jsonb 无法保存 NUL 和未配对的 UTF-16 代理项。
export function storedText(value: string) {
  return value.toWellFormed().replaceAll('\0', '�')
}

function storedJson(value: unknown): Prisma.InputJsonValue | null {
  if (typeof value === 'string') return storedText(value)
  if (Array.isArray(value)) return value.map(storedJson)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [storedText(key), storedJson(item)]),
    )
  return typeof value === 'boolean' || typeof value === 'number' ? value : null
}

export function frame(sequence: number, body: object, retain = true) {
  // 一个协议帧可同时携带状态、消息与产物，保留原子顺序且只保存一份正文。
  const kinds = new Set<EventKind>()
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) return value.forEach(visit)
    for (const [key, child] of Object.entries(value)) {
      if (key === 'error') kinds.add('error')
      if (key === 'status') kinds.add('status')
      if (
        (key === 'message' && typeof child === 'object') ||
        (key === 'history' && Array.isArray(child) && child.length)
      )
        kinds.add('message')
      if (key === 'artifact' || (key === 'artifacts' && Array.isArray(child) && child.length))
        kinds.add('artifact')
      if (key === 'raw' || key === 'url') kinds.add('file')
      if (key !== 'metadata' && key !== 'data') visit(child)
    }
  }
  visit(body)
  return {
    sequence,
    direction: sequence === 1 ? 'request' : 'response',
    kinds: [...kinds],
    payload: retain ? (storedJson(body) as Prisma.InputJsonObject) : {},
  }
}
