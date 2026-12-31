import { createHash } from 'node:crypto'
import { NotFoundException } from '@nestjs/common'
import { Prisma, type Invocation, type PlaygroundConversation } from './generated/prisma/client.js'
import { sends } from './conversations.js'
import { bodyState, readable } from './retention.js'

type Conversation = Pick<
  PlaygroundConversation,
  'id' | 'execution' | 'activeTaskId' | 'contextId' | 'taskState'
>
type Call = Pick<
  Invocation,
  'id' | 'method' | 'status' | 'taskState' | 'bodyRemoved' | 'bodyExpiresAt'
> & { sequence: number }

// 一页按发送轮次截取。任务查询、取消、恢复订阅和对应的用户消息始终在同一页。
async function historyWindow(tx: Prisma.TransactionClient, id: string, before?: string) {
  const where = { conversationId: id, method: { in: sends } }
  const select = { id: true, startedAt: true }
  const end =
    typeof before === 'string' && before
      ? await tx.invocation.findFirst({ where: { ...where, id: before }, select })
      : null
  if (before && !end) throw new NotFoundException()
  const turns = await tx.invocation.findMany({
    where: {
      ...where,
      ...(end && {
        OR: [
          { startedAt: { lt: end.startedAt } },
          { startedAt: end.startedAt, id: { lt: end.id } },
        ],
      }),
    },
    take: 11,
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select,
  })
  const start = turns[Math.min(9, turns.length - 1)]
  if (!start) return { next: null, calls: [] }
  // 用复合主键反向取末帧。落库失败可能跳号，帧数不能代替序号。
  const calls = await tx.$queryRaw<Call[]>`
    SELECT i.id, i.method, i.status, i."taskState", i."bodyRemoved", i."bodyExpiresAt",
      COALESCE((SELECT sequence FROM "InvocationEvent" WHERE "invocationId" = i.id
        ORDER BY sequence DESC LIMIT 1), 0) AS sequence
    FROM "Invocation" i
    WHERE i."conversationId" = ${id}
      AND (i."startedAt", i.id) >= (${start.startedAt}, ${start.id})
      ${end ? Prisma.sql`AND (i."startedAt", i.id) < (${end.startedAt}, ${end.id})` : Prisma.empty}
    ORDER BY i."startedAt", i.id`
  return { next: turns.length > 10 ? start.id : null, calls }
}

async function readCalls(tx: Prisma.TransactionClient, calls: Call[], after?: number) {
  const ids = calls.filter((call) => bodyState(call) === 'available').map((call) => call.id)
  const events = ids.length
    ? await tx.invocationEvent.findMany({
        where: {
          invocationId: { in: ids },
          invocation: readable(),
          ...(after && { sequence: { gt: after } }),
        },
        orderBy: [{ invocationId: 'asc' }, { sequence: 'asc' }],
        select: { invocationId: true, payload: true },
      })
    : []
  const byCall = Map.groupBy(events, (event) => event.invocationId)
  return calls.map(({ bodyRemoved, ...call }) => {
    const state = bodyState({ bodyRemoved, bodyExpiresAt: call.bodyExpiresAt })
    const visible = state === 'available' ? byCall.get(call.id) : undefined
    return { ...call, bodyState: state, events: visible?.map(({ payload }) => ({ payload })) ?? [] }
  })
}

const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('base64url')

// 调用者在同一事务中完成历史阅读权限及会话归属检查。只允许最后一条调用追加帧。
export async function conversationHistory(
  tx: Prisma.TransactionClient,
  row: Conversation,
  { before, known, after }: { before?: string; known?: string; after?: string },
) {
  const { calls, next } = await historyWindow(tx, row.id, before)
  const tail = calls.at(-1)
  let tag: string | undefined
  if (tail && !before && (row.execution === 'running' || (known && after))) {
    const states = calls.map(bodyState)
    // 分页边界、其他调用和任一正文期限变化时，原有页面不能继续作为追加的基础。
    const base = digest([
      row.id,
      next,
      calls.slice(0, -1),
      tail.id,
      tail.method,
      tail.bodyExpiresAt,
      states,
    ])
    const status = digest([row, tail.status, tail.taskState])
    tag = `W/"${base}.${tail.sequence}.${status}"`
    if (known === tag) {
      if (after === undefined || after === String(tail.sequence)) return { tag, data: undefined }
      // 显式序号与版本不一致，返回整页。避免 Express 按相同 ETag 自动转成 304。
      tag = undefined
    }

    const cursor = known?.match(/^W\/"([\w-]{43})\.([1-9]\d{0,9})\.[\w-]{43}"$/)
    if (
      cursor &&
      cursor[1] === base &&
      cursor[2] === after &&
      Number(after) <= tail.sequence &&
      states.at(-1) === 'available'
    ) {
      const [append] = await readCalls(tx, [tail], Number(after))
      // 即使没有新帧，也要交付断流、终态等会话变化。读取期间到期则重新投影全页。
      if (calls.every((call, i) => bodyState(call) === states[i]))
        return { tag, data: { ...row, after: Number(after), append } }
    }
  }
  return { tag, data: { ...row, next, invocations: await readCalls(tx, calls) } }
}
