import { diagnosticText, translate } from '@/i18n'
import { ListTasksResponse, Message, type Task } from '@a2a-js/sdk'
import type { InvocationEvent } from '@shunhua/contracts'
import { A2AArtifact, A2AMessage, TaskStatus } from '@/components/a2a/display'
import { decodeEvent } from '@/lib/a2a/protocol'

function bubble(message?: Message) {
  return message && <A2AMessage key={message.messageId} message={message} />
}
function task(item: Task, sent?: string) {
  return (
    <div key={item.id} className="flex flex-col gap-3">
      <p className="font-mono text-xs text-muted-foreground">{item.id}</p>
      {item.history
        .filter((m) => m.messageId !== sent && m.messageId !== item.status?.message?.messageId)
        .map(bubble)}
      {item.status && <TaskStatus state={item.status.state} />}
      {bubble(item.status?.message)}
      {item.artifacts.map((a) => (
        <A2AArtifact key={a.artifactId} artifact={a} />
      ))}
    </div>
  )
}

export function messages(method: string, frame: InvocationEvent, sent?: string) {
  try {
    const { params, result, error } = frame.payload as {
      params?: { message?: unknown; id?: string }
      result?: unknown
      error?: { code: number; message: string }
    }
    if (frame.direction === 'request') {
      if (params?.message) return bubble(Message.fromJSON(params.message))
      return (
        <p>
          {method} {params?.id && String(params.id)}
        </p>
      )
    }
    if (error)
      return (
        <p className="text-destructive">
          {translate('A2A 错误 ')}
          {error.code} · {diagnosticText(error.message)}
        </p>
      )
    if (method === 'ListTasks') {
      const list = ListTasksResponse.fromJSON(result)
      return (
        <>
          <p>
            {translate('返回 {{count}} 个任务，共 {{total}} 个', {
              count: list.tasks.length,
              total: list.totalSize,
            })}
          </p>
          {list.tasks.map((t) => task(t))}
        </>
      )
    }
    const event = decodeEvent(method, result)
    switch (event?.$case) {
      case 'message':
        return bubble(event.value)
      case 'task':
        return task(event.value, sent)
      case 'statusUpdate':
        return (
          <>
            {event.value.status && <TaskStatus state={event.value.status.state} />}
            {bubble(event.value.status?.message)}
          </>
        )
      case 'artifactUpdate': {
        const { artifact: item, append, lastChunk } = event.value
        if (item) return <A2AArtifact artifact={item} chunk={{ append, last: lastChunk }} />
      }
    }
  } catch {
    // 非法请求、异常帧仍可从协议视图核对。
  }
  return <p>{translate('请在协议视图查看此事件。')}</p>
}
