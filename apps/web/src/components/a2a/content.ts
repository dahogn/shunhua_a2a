import { isJson, mediaType } from '@shunhua/contracts'
import type { Part } from '@a2a-js/sdk'

export function externalUrl(value: string) {
  const url = URL.parse(value)
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
    ? url
    : undefined
}

export function isPreviewable(mime: string) {
  return /^(image\/(png|jpeg|gif|webp|avif|bmp)|audio\/(mpeg|ogg|wav|webm|mp4|flac)|video\/(mp4|webm|ogg))$/.test(
    mediaType(mime),
  )
}

export function previewType(part: Part) {
  return part.content?.$case === 'raw' && isPreviewable(part.mediaType)
    ? mediaType(part.mediaType)
    : 'application/octet-stream'
}

// 任务快照可能把一篇正文保存在多个 Part 中，切点甚至在 Markdown 标记内部。
// 只拼接同一产物中相邻、同格式的无文件名正文，保留原始协议和独立附件。
export function artifactParts(parts: Part[]) {
  if (parts.length < 2) return parts
  const result: Part[] = []
  for (const part of parts) {
    const last = result.at(-1)
    if (
      last?.content?.$case === 'text' &&
      part.content?.$case === 'text' &&
      !last.filename &&
      !part.filename &&
      mediaType(last.mediaType) === mediaType(part.mediaType) &&
      ['', 'text/plain', 'text/markdown'].includes(mediaType(part.mediaType))
    ) {
      result[result.length - 1] = {
        ...last,
        content: { $case: 'text', value: last.content.value + part.content.value },
      }
    } else result.push(part)
  }
  return result
}

export function readablePart(part: Part, agent: boolean) {
  const { content } = part
  const mime = mediaType(part.mediaType)
  if (content?.$case === 'data') return { kind: 'json' as const, value: content.value }
  let value: string
  if (content?.$case === 'text') value = content.value
  else if (
    content?.$case === 'raw' &&
    content.value.length <= 256 * 1024 &&
    (['text/plain', 'text/markdown', 'text/csv'].includes(mime) || isJson(mime))
  ) {
    try {
      value = new TextDecoder('utf-8', { fatal: true }).decode(content.value)
    } catch {
      return
    }
  } else return
  if (isJson(mime)) {
    try {
      return { kind: 'json' as const, value: JSON.parse(value) as unknown }
    } catch {
      // 服务端可能返回未完成的 JSON，保留收到的文本。
    }
  }
  return {
    kind: mime === 'text/markdown' || (agent && !mime) ? ('markdown' as const) : ('text' as const),
    value,
  }
}
