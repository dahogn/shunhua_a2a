import { invalid, missing, type Call, type inspectResult } from '@shunhua/a2a'
import { terminalTaskStates as terminal } from '@shunhua/contracts'
import { origins } from './auth.js'
import type { Database } from './database.js'
import type { Prisma, PlaygroundConversation } from './generated/prisma/client.js'
import { storedText } from './observation.js'
import { message } from './language.js'
import { bodyState } from './retention.js'

export const conversationHeader = 'X-Shunhua-Conversation-Id'
type Owner = { spaceId: string; targetId: string; userId: string }

function title(params: unknown) {
  const parts = (params as { message?: { parts?: { text?: string; data?: unknown }[] } })?.message
    ?.parts
  const text = parts?.find((p) => p.text?.trim())?.text?.trim()
  return text
    ? storedText(Array.from(text).slice(0, 36).join(''))
    : parts?.some((p) => p.data !== undefined)
      ? message('结构化数据')
      : message('文件分析')
}

export const sends = ['SendMessage', 'SendStreamingMessage']

// 仅跟踪仍在直接接收上游结果的请求。实例失联后由数据库中的到期时间触发接管。
export const receivers = new Map<string, AbortController>()
export const leaseUntil = () => new Date(Date.now() + 12_000)
export const idle = { execution: 'idle', receiverId: null, receiverOrigin: null, recoverAt: null }

// 只从网页登录入口建立关联。行锁只覆盖本地检查和登记，调用上游前释放。
export async function attachConversation(
  db: Database,
  owner: Owner,
  id: string | undefined,
  logId: string,
  method: string,
  call: Call,
  recovering?: string,
) {
  const sending = sends.includes(method)
  if (!id && !sending) return
  const running = {
    execution: 'running',
    receiverId: logId,
    receiverOrigin: origins[0],
    recoverAt: leaseUntil(),
  }
  // 排序只随用户消息和任务进展变化，后台续期及轮询保持原顺序。
  const send = { ...running, updatedAt: new Date(), lastSendId: logId }
  return db.$transaction(async (tx) => {
    let row: PlaygroundConversation
    // 始终先锁调用，再锁会话，与策略收紧及事件落库保持一致。
    const [log] = await tx.$queryRaw<
      { startedAt: Date; bodyRemoved: boolean; bodyExpiresAt: Date | null }[]
    >`SELECT "startedAt", "bodyRemoved", "bodyExpiresAt" FROM "Invocation" WHERE id=${logId} FOR UPDATE`
    if (!log) throw missing()
    if (!id) {
      row = await tx.playgroundConversation.create({
        data: {
          ...owner,
          ...send,
          createdAt: log.startedAt,
          title: bodyState(log) === 'available' ? title(call.params) : '',
          titleExpiresAt: log.bodyExpiresAt,
          contextId: call.contextId || null,
          activeTaskId: call.taskId || null,
        },
      })
    } else {
      const [current] = await tx.$queryRaw<PlaygroundConversation[]>`
        SELECT * FROM "PlaygroundConversation" WHERE id = ${id}
          AND "spaceId" = ${owner.spaceId} AND "userId" = ${owner.userId}
          AND "targetId" = ${owner.targetId} FOR UPDATE`
      if (!current) throw missing()
      if (
        recovering &&
        (current.receiverId !== recovering || current.receiverOrigin !== origins[0])
      )
        throw missing()
      if (!recovering && current.execution === 'running' && method !== 'CancelTask') throw invalid()
      if (sending) {
        if (
          (call.contextId || null) !== current.contextId ||
          (call.taskId || null) !== current.activeTaskId ||
          (current.activeTaskId && current.taskState !== 'TASK_STATE_INPUT_REQUIRED')
        )
          throw invalid()
        row = await tx.playgroundConversation.update({
          where: { id },
          // 续答期间保留原任务最后确认的状态，直到收到新响应。
          data: { ...send, taskState: current.activeTaskId ? current.taskState : null },
        })
      } else {
        if (!call.taskId || call.taskId !== current.activeTaskId) throw missing()
        row =
          method === 'CancelTask'
            ? current
            : await tx.playgroundConversation.update({ where: { id }, data: running })
      }
    }
    await tx.invocation.update({ where: { id: logId }, data: { conversationId: row.id } })
    return row
  })
}

export async function saveState(
  tx: Prisma.TransactionClient,
  row: PlaygroundConversation,
  event: ReturnType<typeof inspectResult>,
  cancel = false,
) {
  const { contextId, taskId, state } = event
  if (cancel && (!state || !terminal.has(state))) return
  const taskState = state ?? null
  const activeTaskId = taskId && !(state && terminal.has(state)) ? taskId : null
  const settled =
    !activeTaskId || state === 'TASK_STATE_INPUT_REQUIRED' || state === 'TASK_STATE_AUTH_REQUIRED'
  const next = {
    updatedAt: new Date(),
    contextId: contextId || row.contextId,
    activeTaskId,
    taskState,
    ...(settled && idle),
  }
  if (
    !settled &&
    row.contextId === next.contextId &&
    row.activeTaskId === activeTaskId &&
    row.taskState === taskState
  )
    return
  // 旧订阅及并发取消的迟到回执不能覆盖新一轮或已确认的终态。
  const saved = await tx.playgroundConversation.updateMany({
    where: {
      id: row.id,
      lastSendId: row.lastSendId,
      activeTaskId: row.activeTaskId,
      ...(!cancel && { receiverId: row.receiverId }),
    },
    data: next,
  })
  if (saved.count) Object.assign(row, next)
}

export async function finishReceiving(
  tx: Prisma.TransactionClient,
  row: PlaygroundConversation,
  logId: string,
  method: string,
  outcome: 'ok' | 'not_forwarded' | 'failed',
  streaming: boolean,
) {
  if (row.receiverId !== logId) return
  // 投递前失败时保留原任务，不发起后台补查。
  if (outcome === 'not_forwarded') {
    await tx.playgroundConversation.updateMany({
      where: { id: row.id, receiverId: logId },
      data: idle,
    })
    return
  }
  // 已知任务的发送中断只补查一次。查询/订阅失败后留给用户决定，避免失败重试风暴。
  const queried = method === 'GetTask' && outcome === 'ok'
  const poll = queried && !streaming
  const canPoll =
    !poll ||
    (await tx.invocation.findUnique({
      where: { id: row.lastSendId, deadlineAt: { gt: new Date() } },
      select: { id: true },
    }))
  const recover = row.activeTaskId && (sends.includes(method) || (queried && canPoll))
  await tx.playgroundConversation.updateMany({
    where: { id: row.id, receiverId: logId },
    data: recover
      ? { recoverAt: new Date(Date.now() + (poll ? 5000 : 0)) }
      : { ...idle, execution: 'unknown', updatedAt: new Date() },
  })
}
