import { diagnosticText, LocalizedError, translate, type Message as Label } from '../../i18n'
import {
  A2A_PROTOCOL_VERSION,
  A2A_VERSION_HEADER,
  CancelTaskRequest,
  GetTaskRequest,
  parseSseStream,
  Role,
  SendMessageRequest,
  SubscribeToTaskRequest,
  StreamResponse,
  Task,
  TaskState,
  type Artifact,
  type Message,
  type Part,
} from '@a2a-js/sdk'
import { Buffer as BrowserBuffer } from 'buffer/index.js'
import { request } from '../api'

// SDK 的 raw 编解码同时引用 Buffer 和 globalThis.Buffer。
if (!globalThis.Buffer) Object.assign(globalThis, { Buffer: BrowserBuffer })

export type Reply = {
  contextId?: string
  taskId?: string
  state?: TaskState
  messages: Message[]
  messageStates?: ReadonlyMap<number, TaskState>
  artifacts: Artifact[]
  progress: Record<string, 'receiving' | 'partial' | 'complete'>
}
export const empty: Reply = { messages: [], artifacts: [], progress: {} }

const states: Partial<Record<TaskState, Label>> = {
  [TaskState.TASK_STATE_SUBMITTED]: '已提交',
  [TaskState.TASK_STATE_WORKING]: '处理中',
  [TaskState.TASK_STATE_COMPLETED]: '已完成',
  [TaskState.TASK_STATE_FAILED]: '任务失败',
  [TaskState.TASK_STATE_REJECTED]: '任务被拒绝',
  [TaskState.TASK_STATE_CANCELED]: '已取消',
  [TaskState.TASK_STATE_INPUT_REQUIRED]: '等待补充输入',
  [TaskState.TASK_STATE_AUTH_REQUIRED]: '需要上游认证',
}

export function taskLabel(state: TaskState) {
  const key = states[state]
  return key && translate(key)
}

export function inProgress(state?: TaskState) {
  return state === TaskState.TASK_STATE_SUBMITTED || state === TaskState.TASK_STATE_WORKING
}

export function replyContent(reply: Reply) {
  const updates: Message[] = []
  const { messageStates } = reply
  if (!messageStates?.size) return { updates, messages: reply.messages }
  for (const [index, state] of messageStates) {
    if (inProgress(state)) updates.push(reply.messages[index])
  }
  const messages = reply.messages.filter((_, index) => {
    const state = messageStates.get(index)
    if (
      state === TaskState.TASK_STATE_INPUT_REQUIRED ||
      state === TaskState.TASK_STATE_AUTH_REQUIRED
    )
      return state === reply.state
    return !inProgress(state)
  })
  return { updates, messages }
}

export function pending(reply: Reply) {
  return (
    !!reply.taskId &&
    (!reply.state || inProgress(reply.state) || reply.state === TaskState.TASK_STATE_AUTH_REQUIRED)
  )
}

// 内网 HTTP 环境也能生成消息与请求标识。
function uniqueId() {
  return crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-')
}

export function messageRequest(parts: Part[], streaming: boolean, previous: Reply) {
  const params = SendMessageRequest.fromJSON({
    message: {
      messageId: uniqueId(),
      role: 'ROLE_USER',
      contextId: previous.contextId,
      taskId: previous.state === TaskState.TASK_STATE_INPUT_REQUIRED ? previous.taskId : undefined,
    },
  })
  const message = params.message!
  message.parts = parts
  const rpc = {
    jsonrpc: '2.0',
    id: uniqueId(),
    method: streaming ? 'SendStreamingMessage' : 'SendMessage',
    params: SendMessageRequest.toJSON(params),
  }
  return { rpc, message }
}

export function taskRequest(
  id: string,
  method: 'GetTask' | 'CancelTask' | 'SubscribeToTask' = 'GetTask',
) {
  return {
    jsonrpc: '2.0',
    id: uniqueId(),
    method,
    params:
      method === 'GetTask'
        ? GetTaskRequest.toJSON(GetTaskRequest.fromJSON({ id }))
        : method === 'CancelTask'
          ? CancelTaskRequest.toJSON(CancelTaskRequest.fromJSON({ id }))
          : SubscribeToTaskRequest.toJSON(SubscribeToTaskRequest.fromJSON({ id })),
  }
}
export type Rpc = ReturnType<typeof messageRequest>['rpc']

export function isStream(rpc: Rpc) {
  return rpc.method === 'SendStreamingMessage' || rpc.method === 'SubscribeToTask'
}

export async function* responses(
  path: string,
  rpc: Rpc,
  signal: AbortSignal,
  conversation: { id?: string; attached: (id: string, invocationId?: string) => void },
) {
  const streaming = isStream(rpc)
  const header = 'X-Shunhua-Conversation-Id'
  const res = await request(path + '/playground', 'POST', rpc, {
    headers: {
      [A2A_VERSION_HEADER]: A2A_PROTOCOL_VERSION,
      Accept: streaming ? 'text/event-stream' : 'application/json',
      ...(conversation.id && { [header]: conversation.id }),
    },
    signal,
  })
  const id = res.headers.get(header)
  if (id && !signal.aborted)
    conversation.attached(id, res.headers.get('X-Shunhua-Invocation-Id') ?? undefined)
  if (res.headers.get('Content-Type')?.startsWith('text/event-stream')) {
    let received = false
    for await (const event of parseSseStream(res)) {
      received = true
      yield event.data
    }
    if (!received) throw new LocalizedError('未收到流式响应')
  } else {
    yield await res.text()
  }
}

function addMessage(messages: Message[], message?: Message) {
  if (!message || message.role === Role.ROLE_USER) return messages
  const index = messages.findIndex((m) => m.messageId && m.messageId === message.messageId)
  return index < 0 ? [...messages, message] : messages.with(index, message)
}

// 同 ID 的消息原位更新，历史快照没有状态，不覆盖已知来源。
// Map 只存位置与状态，按最近一次显式更新排序，便于显示最新进度。
function collectMessages(
  previous: Reply,
  message?: Message,
  state?: TaskState,
  history?: Message[],
) {
  const current = history?.reduce(addMessage, previous.messages) ?? previous.messages
  const messages = addMessage(current, message)
  if (!state && !previous.messageStates) return { messages }
  if (!message || messages === current) return { messages, messageStates: previous.messageStates }
  const index = messages.indexOf(message)
  const messageStates = new Map(previous.messageStates)
  messageStates.delete(index)
  if (state) messageStates.set(index, state)
  return { messages, messageStates }
}

export function decodeEvent(method: string, result: unknown) {
  return method === 'GetTask' || method === 'CancelTask'
    ? { $case: 'task' as const, value: Task.fromJSON(result) }
    : StreamResponse.fromJSON(result).payload
}

type Raw = Extract<Part['content'], { $case: 'raw' }>
type Chunk = { bytes: Raw['value']; previous?: Chunk }
const chunks = new WeakMap<Raw, Chunk>()

// 接收中只展示文件名。共享不可变的分片前缀，首次预览或下载时才合并，旧快照仍可独立读取。
function appendRaw(first: Raw, next: Raw): Raw {
  let bytes: Buffer | undefined
  const content: Raw = {
    $case: 'raw',
    get value() {
      if (!bytes) {
        const parts = []
        for (let part = chunks.get(content); part; part = part.previous) parts.push(part.bytes)
        bytes = Buffer.concat(parts.reverse())
        chunks.delete(content)
      }
      return bytes
    },
  }
  chunks.set(content, { bytes: next.value, previous: chunks.get(first) ?? { bytes: first.value } })
  return content
}

// 追加事件可能把同一文件拆成多段。只合并边界上格式和文件名相符的连续内容。
function appendParts(parts: Part[], more: Part[]) {
  const a = parts.at(-1)
  const b = more[0]
  if (
    a &&
    b &&
    (!b.filename || b.filename === a.filename) &&
    (!b.mediaType || b.mediaType === a.mediaType)
  ) {
    let content: Part['content']
    if (a.content?.$case === 'raw' && b.content?.$case === 'raw')
      content = appendRaw(a.content, b.content)
    if (a.content?.$case === 'text' && b.content?.$case === 'text')
      content = { $case: 'text', value: a.content.value + b.content.value }
    if (content) return [...parts.slice(0, -1), { ...a, content }, ...more.slice(1)]
  }
  return [...parts, ...more]
}

function withProgress(reply: Reply, done: 'partial' | 'complete'): Reply {
  const progress = { ...reply.progress }
  for (const [id, state] of Object.entries(progress)) {
    if (state === 'receiving') progress[id] = done
  }
  return { ...reply, progress }
}

export function disconnected(reply: Reply) {
  return withProgress(reply, 'partial')
}

export function receive(previous: Reply, rpc: Rpc, data: string, first = false): Reply {
  const frame = JSON.parse(data)
  if (frame?.jsonrpc !== '2.0' || frame.id !== rpc.id) throw new LocalizedError('响应与请求不匹配')
  if (frame.error)
    throw new ProtocolError(
      frame.error.code,
      frame.error.message,
      first && frame.error.data?.delivery === 'not_forwarded',
    )
  const event = decodeEvent(rpc.method, frame.result)
  if (!event) throw new LocalizedError('无法识别智能体响应')
  if (
    first &&
    isStream(rpc) &&
    event.$case !== 'task' &&
    !(event.$case === 'message' && rpc.method === 'SendStreamingMessage')
  )
    throw new LocalizedError('未收到任务快照，请重新查询任务。')
  return applyEvent(previous, rpc.method, event)
}

export function applyEvent(
  previous: Reply,
  method: string,
  event: NonNullable<ReturnType<typeof decodeEvent>>,
): Reply {
  const contextId = event.value.contextId || previous.contextId
  const taskId = event.$case === 'task' ? event.value.id : event.value.taskId
  if (
    (previous.taskId && taskId && taskId !== previous.taskId) ||
    (previous.contextId && contextId !== previous.contextId)
  )
    throw new LocalizedError('任务或上下文不匹配')
  if (event.$case === 'message') {
    return { ...empty, contextId, ...collectMessages(previous, event.value) }
  }
  if (event.$case === 'task') {
    const { id, history, status } = event.value
    // 快照整体替换流式结果。终止任务的简略回应可能只有状态，仍保留收到的片段。
    const completed = status?.state === TaskState.TASK_STATE_COMPLETED
    const working = inProgress(status?.state)
    const artifacts =
      !working && !completed && !event.value.artifacts.length
        ? previous.artifacts
        : event.value.artifacts
    // 任务历史可能同时包含前几轮输入和本轮多个结果。
    const start = history.findLastIndex((m) => m.role === Role.ROLE_USER) + 1
    return {
      taskId: id,
      contextId,
      state: status?.state,
      artifacts,
      progress: Object.fromEntries(
        artifacts.map(({ artifactId }) => [
          artifactId,
          completed || previous.progress[artifactId] === 'complete'
            ? 'complete'
            : working && (method === 'SendStreamingMessage' || method === 'SubscribeToTask')
              ? 'receiving'
              : 'partial',
        ]),
      ),
      ...collectMessages(previous, status?.message, status?.state, history.slice(start)),
    }
  }
  const next = { ...previous, taskId: event.value.taskId, contextId }
  if (event.$case === 'statusUpdate') {
    const { status } = event.value
    const reply = {
      ...next,
      state: status?.state,
      ...collectMessages(next, status?.message, status?.state),
    }
    if (inProgress(status?.state)) return reply
    return withProgress(
      reply,
      status?.state === TaskState.TASK_STATE_COMPLETED ? 'complete' : 'partial',
    )
  }
  const { artifact, append, lastChunk } = event.value
  if (!artifact?.artifactId) throw new LocalizedError('未收到有效的任务产物')
  const index = next.artifacts.findIndex((a) => a.artifactId === artifact.artifactId)
  const old = next.artifacts[index]
  if (append && old) {
    artifact.name ||= old.name
    artifact.description ||= old.description
    if (old.metadata) artifact.metadata = { ...old.metadata, ...artifact.metadata }
    artifact.extensions = [...new Set([...old.extensions, ...artifact.extensions])]
    artifact.parts = appendParts(old.parts, artifact.parts)
  }
  // 未收到开头的追加片段即使带有末段标志，也不能作为完整文件展示。
  const incomplete = append && (!old || previous.progress[artifact.artifactId] === 'partial')
  next.progress = {
    ...previous.progress,
    [artifact.artifactId]: incomplete ? 'partial' : lastChunk ? 'complete' : 'receiving',
  }
  next.artifacts = old ? next.artifacts.with(index, artifact) : [...next.artifacts, artifact]
  return next
}

export class ProtocolError extends LocalizedError {
  readonly code: number
  readonly notForwarded: boolean
  constructor(code: number, message: string, notForwarded = false) {
    super(() =>
      notForwarded
        ? translate('消息未投递。{{reason}}', { reason: diagnosticText(message) })
        : translate('A2A 错误 {{code}} · {{message}}', { code, message: diagnosticText(message) }),
    )
    this.code = code
    this.notForwarded = notForwarded
  }
}
