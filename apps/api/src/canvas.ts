import { BadRequestException } from '@nestjs/common'
import { z } from 'zod/mini'
import {
  canvasQuery,
  type ActivityCall,
  type ActivityDay,
  type CanvasCall,
  type CanvasUpdate,
} from '@shunhua/contracts'
import { accessFor } from './access.js'
import { Prisma } from './generated/prisma/client.js'
import type { Database } from './database.js'
import { maskText } from './observation.js'
import { sends } from './conversations.js'

const allowed = (blocked: string[], target = Prisma.sql`i."targetId"`) =>
  blocked.length ? Prisma.sql`AND ${target} <> ALL(${blocked}::text[])` : Prisma.empty

const root = Prisma.sql`LEFT JOIN "Invocation" root
  ON root.id=i."rootInvocationId" AND root."spaceId"=i."spaceId"`

// 仅在会话归属需要穿过委托链且存在正文限制时核实路径，避免从下游反推受限会话。
function ownConversation(viewer: string, redacted: string[]) {
  const path = redacted.length
    ? Prisma.sql`AND EXISTS (
    WITH RECURSIVE chain AS (
      SELECT id, "parentInvocationId" FROM "Invocation" p
      WHERE p.id=i."parentInvocationId" AND p."spaceId"=i."spaceId"
        ${allowed(redacted, Prisma.sql`p."targetId"`)}
      UNION
      SELECT p.id, p."parentInvocationId" FROM "Invocation" p
      JOIN chain ON p.id=chain."parentInvocationId"
      WHERE p."spaceId"=i."spaceId" ${allowed(redacted, Prisma.sql`p."targetId"`)}
    ) SELECT 1 FROM chain WHERE id=root.id
  )`
    : Prisma.empty
  return Prisma.sql`CASE WHEN i.caller=${'user:' + viewer} ${allowed(redacted)} THEN i."conversationId"
    WHEN root.caller=${'user:' + viewer} ${allowed(redacted)} ${path} THEN root."conversationId" END`
}
const clientOnly = Prisma.sql`EXISTS (SELECT FROM "Agent" a WHERE a."spaceId"=i."spaceId"
  AND a.id=substring(i.caller from 7) AND i.caller LIKE 'agent:%' AND a."cardUrl" IS NULL)`
const startedIn = (spaceId: string, from: number, to?: number) => Prisma.sql`
  i."spaceId"=${spaceId} AND i."startedAt">=${new Date(from)}
  ${to === undefined ? Prisma.empty : Prisma.sql`AND i."startedAt"<${new Date(to)}`}`

const activityQuery = z.extend(canvasQuery, {
  to: z.iso.datetime(),
  business: z.optional(z.enum(['0', '1'])),
  conversationId: z.optional(z.string().check(z.maxLength(128), z.regex(/^[\w-]+$/))),
  timeZone: z.optional(z.string().check(z.maxLength(64), z.regex(/^[A-Za-z]/))),
})

export async function activity(
  tx: Prisma.TransactionClient,
  spaceId: string,
  viewer: string,
  query: unknown,
) {
  const input = activityQuery.safeParse(query)
  if (!input.success) throw new BadRequestException('调用分布查询条件无效')
  const { business, conversationId, timeZone } = input.data
  const from = Date.parse(input.data.from)
  const to = Date.parse(input.data.to)
  if (to <= from) throw new BadRequestException('结束时间应晚于开始时间')
  const { unobserved, redacted } = await accessFor(tx, spaceId, 'user:' + viewer)
  const scope = Prisma.sql`
    FROM "Invocation" i
    ${conversationId ? root : Prisma.empty}
    WHERE ${startedIn(spaceId, from, to)}
    ${allowed(unobserved)}
    ${business === '1' ? Prisma.sql`AND i.method IN (${Prisma.join(sends)})` : Prisma.empty}
    ${conversationId ? Prisma.sql`AND ${ownConversation(viewer, redacted)}=${conversationId}` : Prisma.empty}`
  if (timeZone) {
    let zone: string
    try {
      zone = new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone
    } catch {
      throw new BadRequestException('时区无效')
    }
    // startedAt 为无时区的 UTC 时间。按浏览器本地日期分组，包含夏令时切换日。
    return tx.$queryRaw<ActivityDay[]>`
      SELECT to_char(i."startedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS day,
        count(*)::int AS count
      ${scope} GROUP BY 1 ORDER BY 1`
  }
  return tx.$queryRaw<ActivityCall[]>`
    SELECT i."startedAt", i."finishedAt" AS "responseAt", i.caller, i."targetId",
      ${clientOnly} AS "clientOnly", i.status
    ${scope} ORDER BY i."startedAt", i.id`
}

const pageSize = 100

export async function topology(
  db: Database,
  spaceId: string,
  ids: Set<string>,
  from: number,
  to: number | undefined,
  seen: Map<string, number>,
  viewer: string,
  { unobserved, redacted }: { unobserved: string[]; redacted: string[] },
  after?: Pick<CanvasCall, 'startedAt' | 'id'>,
): Promise<CanvasUpdate> {
  const snapshot = !ids.size
  if (snapshot && !after) seen.clear()
  const cursor = after
    ? Prisma.sql`AND (i."startedAt", i.id) > (${new Date(after.startedAt)}, ${after.id})`
    : Prisma.empty
  // 普通单次响应只用 responseAt。流式响应从已发送的帧索引末端续读。
  const changes = snapshot
    ? Prisma.empty
    : Prisma.sql`JOIN (VALUES ${Prisma.join(
        [...ids].map((id) => Prisma.sql`(${id}, ${seen.get(id) ?? 1}::int)`),
      )}) changed(id, seq) ON changed.id=i.id`
  // 仅使用 Tasks 核实的关联，正文清理不改变时间索引和任务归属。
  const calls = await db.$queryRaw<CanvasCall[]>`
    WITH batch AS MATERIALIZED (
      SELECT i.*, ${snapshot ? Prisma.sql`1` : Prisma.sql`changed.seq`} AS "frameAfter"
      FROM "Invocation" i ${changes}
      WHERE ${startedIn(spaceId, from, to)} ${allowed(unobserved)} ${cursor}
      ORDER BY i."startedAt", i.id
      ${snapshot ? Prisma.sql`LIMIT ${pageSize + 1}` : Prisma.empty}
    )
    SELECT i.id, i.caller, i."callerName", i."targetId", i."targetName", i.method, i."startedAt", i.status,
      parent.id AS "parentInvocationId",
      ${ownConversation(viewer, redacted)} AS "conversationId", ${clientOnly} AS "clientOnly",
      i."taskState", COALESCE(last.sequence,0) AS sequence,
      CASE WHEN i.status='DISCONNECTED' THEN i."finishedAt"
        WHEN last.sequence>1 THEN last."occurredAt" ELSE i."finishedAt" END AS "responseAt",
      CASE WHEN last.sequence>2 OR (last.sequence>1 AND i.status='DISCONNECTED') THEN
        ARRAY(SELECT (EXTRACT(EPOCH FROM e."occurredAt")*1000)::double precision
          FROM "InvocationEvent" e WHERE e."invocationId"=i.id AND e.sequence>i."frameAfter"
          ORDER BY e.sequence)
      END AS "frameTimes",
      CASE WHEN true ${allowed(redacted)} THEN i."contextId" END AS "contextId",
      CASE WHEN true ${allowed(redacted)} THEN i."taskId" END AS "taskId"
    FROM batch i
    ${root}
    LEFT JOIN "Invocation" parent ON parent.id=i."parentInvocationId" AND parent."spaceId"=i."spaceId"
      ${allowed(unobserved, Prisma.sql`parent."targetId"`)}
    LEFT JOIN LATERAL (
      SELECT sequence,"occurredAt" FROM "InvocationEvent" WHERE "invocationId"=i.id ORDER BY sequence DESC LIMIT 1
    ) last ON true
    ORDER BY i."startedAt", i.id`
  const more = snapshot && calls.length > pageSize
  if (more) calls.pop()
  for (const call of calls) {
    seen.set(call.id, call.frameTimes ? call.sequence : 1)
    for (const key of ['contextId', 'taskId'] as const) {
      const id = call[key]
      if (id && maskText(id) !== id) call[key] = null
    }
  }
  return { snapshot: snapshot && !after, more, now: Date.now(), calls }
}
