import { parseSseStream, StreamResponse, TaskState, taskStateToJSON } from '@a2a-js/sdk'

type TaskRef = { taskId: string; contextId: string }
class LiveError extends Error {
  constructor(reason: string) {
    super(reason + '。请核对原调用和任务，勿直接重发')
  }
}
const stopped = new Set([
  TaskState.TASK_STATE_COMPLETED,
  TaskState.TASK_STATE_FAILED,
  TaskState.TASK_STATE_REJECTED,
  TaskState.TASK_STATE_CANCELED,
  TaskState.TASK_STATE_INPUT_REQUIRED,
  TaskState.TASK_STATE_AUTH_REQUIRED,
])

// Lab 每次交付一份分片文本。调用记录仍需独立核对委托、任务终态及实际成果。
export async function liveResult(
  response: Response,
  id: string,
  options: {
    previous?: TaskRef
    checkPublic: (data: unknown) => void
    onTask: (id: string) => void
  },
) {
  const type = response.headers.get('content-type')?.split(';')[0].trim()
  if (!response.ok || type !== 'text/event-stream') {
    const error = type === 'application/json' ? await response.json().catch(() => null) : null
    if (!response.bodyUsed) await response.body?.cancel().catch(() => {})
    const reason =
      error?.id === id && Number.isSafeInteger(error.error?.code)
        ? 'A2A 错误 ' + error.error.code
        : '入口未返回事件流，HTTP ' + response.status
    throw new LiveError(reason)
  }
  let task: TaskRef | undefined
  let state = TaskState.TASK_STATE_UNSPECIFIED
  let artifactId = ''
  let output = ''
  let lastChunk = false
  try {
    for await (const event of parseSseStream(response)) {
      const frame = JSON.parse(event.data)
      options.checkPublic(frame)
      if (frame?.jsonrpc !== '2.0' || frame.id !== id) throw new LiveError('响应与入口请求不匹配')
      if (event.type === 'error' || frame.error)
        throw new LiveError(
          '入口收到 A2A 错误' +
            (Number.isSafeInteger(frame.error?.code) ? ' ' + frame.error.code : ''),
        )
      const payload = StreamResponse.fromJSON(frame.result).payload
      if (!payload || payload.$case === 'message' || stopped.has(state))
        throw new LiveError('入口任务事件顺序异常')
      if (payload.$case === 'task') {
        const { id: taskId, contextId, status } = payload.value
        if (task || !taskId || !contextId) throw new LiveError('任务快照无效')
        const { previous } = options
        if (previous && (taskId !== previous.taskId || contextId !== previous.contextId))
          throw new LiveError('续接任务不匹配')
        task = { taskId, contextId }
        options.onTask(taskId)
        state = status?.state ?? TaskState.TASK_STATE_UNSPECIFIED
        continue
      }
      if (
        !task ||
        payload.value.taskId !== task.taskId ||
        payload.value.contextId !== task.contextId
      )
        throw new LiveError('事件与入口任务不匹配')
      if (payload.$case === 'statusUpdate') {
        state = payload.value.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED
        continue
      }
      const { artifact, append } = payload.value
      if (
        !artifact?.artifactId ||
        !artifact.parts.length ||
        lastChunk ||
        append !== Boolean(artifactId) ||
        (artifactId && artifactId !== artifact.artifactId)
      )
        throw new LiveError('成果分片不连续')
      artifactId = artifact.artifactId
      lastChunk = payload.value.lastChunk
      for (const part of artifact.parts) {
        if (part.content?.$case !== 'text') throw new LiveError('成果含有非文本分片')
        output += part.content.value
      }
    }
  } catch (error) {
    // 底层异常和 JSON 解析错误可能含有上游原文。
    if (error instanceof LiveError) throw error
    throw new LiveError('入口事件流中断或报文无效，结果未知')
  }
  if (!task || !stopped.has(state)) throw new LiveError('入口事件流已结束，任务结果未知')
  if (state === TaskState.TASK_STATE_COMPLETED && (!lastChunk || !output.trim()))
    throw new LiveError('任务完成但未收到完整成果')
  return { taskId: task.taskId, state: taskStateToJSON(state), output }
}
