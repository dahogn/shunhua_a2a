import { diagnosticText, translate } from '../../i18n'
import { Message, TaskState, type Part } from '@a2a-js/sdk'
import type { InvocationDetail } from '@shunhua/contracts'
import { diagnosis } from '../records/diagnosis'
import { applyEvent, decodeEvent, empty, taskLabel } from '../../lib/a2a/protocol'

function partText(part: Part) {
  const { content, filename, mediaType } = part
  if (content?.$case === 'text') return content.value
  if (content?.$case === 'data') return JSON.stringify(content.value, null, 2)
  if (content?.$case === 'url' || content?.$case === 'raw')
    return [
      translate('附件'),
      filename || (content.$case === 'url' ? translate('链接') : translate('文件')),
      mediaType,
    ]
      .filter(Boolean)
      .join(' · ')
  return translate('其他内容')
}

// 复用在线体验的任务快照、状态及产物追加规则，保留断开前已经收到的内容。
export function excerpt(r: InvocationDetail, request: boolean, updated = false): string {
  const hint = !request && diagnosis(r)
  const notice = hint ? hint.label + ' · ' + hint.detail : ''
  if (r.bodyState && r.bodyState !== 'available') {
    const status = notice || r.method
    return (
      status +
      ' · ' +
      (
        {
          restricted: translate('正文受限'),
          expired: translate('正文已到期'),
          metadata: translate('仅保留元数据'),
        } as const
      )[r.bodyState]
    )
  }
  const [first, ...events] = r.events
  const { method } = r
  try {
    if (request) {
      const params = first?.payload.params as { message?: unknown } | undefined
      if (!params?.message) return method
      return Message.fromJSON(params.message).parts.map(partText).join('\n') || method
    }
    let reply = empty
    const lines: string[] = []
    for (const { payload } of events) {
      if (payload.error) {
        const error = payload.error as { message?: string }
        if (error.message) lines.push(diagnosticText(error.message))
        continue
      }
      if (method === 'ListTasks') {
        const page = payload.result as { tasks?: unknown[]; totalSize?: number }
        lines.push(
          translate('返回 {{count}} 个任务，共 {{total}} 个', {
            count: page.tasks?.length ?? 0,
            total: page.totalSize ?? 0,
          }),
        )
        continue
      }
      const event = decodeEvent(method, payload.result)
      if (event) reply = applyEvent(reply, method, event)
    }
    if (notice) {
      if (lines.length && r.failure && notice.includes(lines[0])) lines.shift()
      lines.unshift(notice)
    }
    // 多次委托会累积进度消息。折叠预览优先展示错误和最终产物，逐帧顺序见详情。
    const body = reply.artifacts.flatMap((a) => a.parts.map(partText))
    for (const m of reply.messages) body.push(...m.parts.map(partText))
    if (
      !updated &&
      reply.state &&
      r.status !== 'ERROR' &&
      r.status !== 'DISCONNECTED' &&
      (!body.length ||
        r.status === 'RUNNING' ||
        r.status === 'FAILED' ||
        reply.state !== TaskState.TASK_STATE_COMPLETED)
    )
      body.push(taskLabel(reply.state) ?? '')
    return (
      [...lines, ...body].filter(Boolean).join('\n') || (updated ? '' : translate('查看协议内容'))
    )
  } catch {
    return notice || translate('查看协议内容')
  }
}
