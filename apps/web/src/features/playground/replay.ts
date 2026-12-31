import { translate } from '../../i18n'
import { Message, TaskState, taskStateFromJSON } from '@a2a-js/sdk'
import type { BodyState } from '@shunhua/contracts'
import { disconnected, empty, receive, type Reply, type Rpc } from '../../lib/a2a/protocol'
import type { Exchange, Turn } from './use-playground'

export type HistoryPage = {
  id: string
  etag?: string
  execution: 'running' | 'unknown' | 'idle'
  contextId: string | null
  activeTaskId: string | null
  taskState: string | null
  next: string | null
  invocations: {
    id: string
    method: string
    status: string
    sequence: number
    taskState: string | null
    bodyState: BodyState
    bodyExpiresAt: string | null
    events: { payload: unknown }[]
  }[]
}

export type HistoryDelta = Omit<HistoryPage, 'next' | 'invocations' | 'etag'> & {
  after: number
  append: HistoryPage['invocations'][number]
}

export function conversationTitle(item: {
  title: string
  titleState: 'available' | 'expired' | 'metadata'
}) {
  if (item.titleState === 'expired') return translate('正文已到期')
  if (item.titleState === 'metadata') return translate('仅保留元数据')
  return item.title
}

export type SavedCall = Omit<HistoryPage['invocations'][number], 'id' | 'events'>

// 实时请求补上网关 ID 时保持组件挂载，避免关闭用户已展开的报文。
export const turnKey = (turn: Turn) => turn.message?.messageId ?? turn.calls[0]?.invocationId

// 仅在同一任务的续答收到有效响应后标记原提问。未投递的尝试仍保留在历史中。
export function answeredQuestions(turns: Turn[]) {
  const answered = new Set<Turn>()
  let question: Turn | undefined
  for (const turn of turns) {
    const send = turn.calls[0]
    if (!send?.frames.length || send.error) continue
    if (question?.reply.taskId && turn.message?.taskId === question.reply.taskId)
      answered.add(question)
    question = turn.reply.state === TaskState.TASK_STATE_INPUT_REQUIRED ? turn : undefined
  }
  return answered
}

export function initialReply(message: Message): Reply {
  return {
    ...empty,
    contextId: message.contextId || undefined,
    ...(message.taskId && { taskId: message.taskId, state: TaskState.TASK_STATE_INPUT_REQUIRED }),
  }
}

const sending = (method: string) => method === 'SendMessage' || method === 'SendStreamingMessage'
const expired = (saved: SavedCall | undefined, now: number) =>
  !!saved?.bodyExpiresAt &&
  saved.bodyState === 'available' &&
  Date.parse(saved.bodyExpiresAt) <= now

function applyFrames(previous: Reply, call: Exchange, start = 0) {
  const { request, stored, frames } = call
  if (!request)
    return stored?.taskState
      ? { ...previous, state: taskStateFromJSON(stored.taskState) }
      : previous
  let reply = previous
  try {
    for (let i = start; i < frames.length; i++) reply = receive(reply, request, frames[i], i === 0)
    if (!frames.length && sending(request.method) && stored && stored.status !== 'RUNNING')
      call.error = '未收到响应，执行结果未知。请核实后再发送。'
  } catch (error) {
    call.error = error instanceof Error ? error : '无法解析历史响应'
  }
  return stored && stored.status !== 'OK' && stored.status !== 'RUNNING'
    ? disconnected(reply)
    : reply
}

function rebuild(calls: Exchange[]): Turn {
  const params = calls[0].request?.params as { message: unknown } | undefined
  const message = params && Message.fromJSON(params.message)
  let reply = message ? initialReply(message) : { ...empty }
  for (const call of calls) reply = applyFrames(reply, call)
  return { message, calls, reply }
}

function currentReply(reply: Reply, page: HistoryPage | HistoryDelta): Reply {
  return {
    ...(page.execution === 'unknown' ? disconnected(reply) : reply),
    contextId: page.contextId ?? undefined,
    state: page.taskState ? taskStateFromJSON(page.taskState) : undefined,
    taskId: page.activeTaskId ?? (page.taskState ? reply.taskId : undefined),
  }
}

// 任务操作按发送轮次归并。正文只决定能否展示内容，续答依据会话中的任务归属。
export function replay(page: HistoryPage, latest = true, live?: Map<string, Exchange>) {
  const groups: Exchange[][] = []
  const now = Date.now()
  for (const { id, events, ...stored } of page.invocations) {
    if (sending(stored.method)) groups.push([])
    const group = groups.at(-1)
    if (!group) continue
    if (expired(stored, now)) stored.bodyState = 'expired'
    const [first, ...responses] = stored.bodyState === 'available' ? events : []
    const current =
      stored.bodyState === 'metadata' || stored.bodyState === 'expired' ? live?.get(id) : undefined
    if (current) group.push({ ...current })
    else
      group.push({
        invocationId: id,
        stored,
        request: first?.payload as Rpc | undefined,
        frames: responses.map((e) => JSON.stringify(e.payload)),
      })
  }
  const turns = groups.map(rebuild)
  const last = turns.at(-1)
  if (latest && last) last.reply = currentReply(last.reply, page)
  return turns
}

// 仅以已落库的可读请求为基准。实时接收的帧数不代表数据库中的序号。
export function historyCursor(turns: Turn[]) {
  const call = turns.at(-1)?.calls.at(-1)
  const stored = call?.stored
  if (
    call?.request &&
    !call.error &&
    stored?.status === 'RUNNING' &&
    stored.bodyState === 'available' &&
    !expired(stored, Date.now())
  )
    return stored.sequence
}

// 保留之前已解码的消息、附件和报文。基准不一致时由调用方重新获取当前页。
export function appendHistory(turns: Turn[], delta: HistoryDelta): Turn[] | null {
  const turn = turns.at(-1)
  const previous = turn?.calls.at(-1)
  const { after, append } = delta
  const { id, events, ...stored } = append
  if (
    !turn ||
    !previous?.stored ||
    previous.invocationId !== id ||
    historyCursor(turns) !== after ||
    previous.stored.method !== stored.method ||
    previous.stored.bodyExpiresAt !== stored.bodyExpiresAt ||
    stored.bodyState !== 'available' ||
    stored.sequence < after + events.length ||
    (!events.length && stored.sequence !== after)
  )
    return null

  const frames = events.length
    ? previous.frames.concat(events.map((event) => JSON.stringify(event.payload)))
    : previous.frames
  const call = { ...previous, stored, frames }
  const reply = applyFrames(turn.reply, call, previous.frames.length)
  return turns.with(-1, {
    ...turn,
    calls: turn.calls.with(-1, call),
    reply: currentReply(reply, delta),
  })
}

export function nextExpiry(turns: Turn[]) {
  let deadline: string | undefined
  for (const turn of turns) {
    for (const { stored } of turn.calls) {
      if (stored?.bodyState !== 'available' || !stored.bodyExpiresAt) continue
      if (!deadline || stored.bodyExpiresAt < deadline) deadline = stored.bodyExpiresAt
    }
  }
  return deadline
}

// 同一轮中不同调用可能分别到期。仅用仍可读的帧重新组装，避免旧附件或分片残留。
export function expireTurns(turns: Turn[], now = Date.now()) {
  return turns.map((turn) => {
    if (!turn.calls.some((c) => expired(c.stored, now))) return turn
    const next = rebuild(
      turn.calls.map((c) =>
        expired(c.stored, now)
          ? {
              invocationId: c.invocationId,
              stored: { ...c.stored!, bodyState: 'expired' },
              frames: [],
            }
          : { ...c },
      ),
    )
    const { taskId, contextId, state } = turn.reply
    return { ...next, reply: { ...next.reply, taskId, contextId, state } }
  })
}

// 刷新仅回读最新一页。仅存元数据时，保留当前页面直接收到的结果，关闭页面后随组件释放。
export function refreshTurns(turns: Turn[], page: HistoryPage) {
  const live = new Map<string, Exchange>()
  for (const turn of turns) {
    for (const call of turn.calls)
      if (call.invocationId && !call.stored) live.set(call.invocationId, call)
  }
  const current = replay(page, true, live)
  const first = current[0]?.calls[0].invocationId
  const start = first ? turns.findIndex((turn) => turn.calls[0]?.invocationId === first) : -1
  return start > 0 ? [...turns.slice(0, start), ...current] : current
}
