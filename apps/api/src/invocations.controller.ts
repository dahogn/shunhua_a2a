import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common'
import { detailQuery, invocationQuery, type PlatformUser } from '@shunhua/contracts'
import { accessFor } from './access.js'
import { Auth, Viewer } from './auth.js'
import { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'
import { projectInvocation, visibleInvocations } from './invocation-scope.js'
import { invocationSnapshot, withChanges } from './agent-changes.js'
import { roleOf } from './spaces.controller.js'
import { maskPayload } from './observation.js'
import { bodyFields, bodyState, readable } from './retention.js'

// Trace 来自外部。只有网关保存的归属和委托边可以补充跨追踪的关联。
async function relatedCalls(
  tx: Prisma.TransactionClient,
  visible: ReturnType<typeof visibleInvocations>,
  redacted: string[],
  id: string,
) {
  const anchor = await tx.invocation.findUnique({
    where: { id, ...visible.where },
    select: {
      traceId: true,
      taskId: true,
      caller: true,
      targetId: true,
      parentInvocation: visible.select.parentInvocation,
    },
  })
  if (!anchor) throw new NotFoundException('找不到调用记录')
  const { traceId, taskId, targetId, caller, parentInvocation } = anchor
  const task = taskId && !redacted.includes(targetId) ? { taskId, targetId, caller } : undefined
  const OR: Prisma.InvocationWhereInput[] = [
    traceId ? { traceId } : { id },
    { parentInvocationId: id },
  ]
  if (parentInvocation) OR.push({ id: parentInvocation.id })
  if (task) OR.push(task)
  return { where: { OR }, task }
}

@Controller('spaces/:spaceId/invocations')
@UseGuards(Auth)
export class InvocationsController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get()
  list(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Query() query: unknown) {
    const input = invocationQuery.safeParse(query)
    if (!input.success) throw new BadRequestException('查询条件无效')
    const { page, pageSize, q, method, status, from, to, sort, order } = input.data
    if (from && to && Date.parse(from) >= Date.parse(to))
      throw new BadRequestException('结束时间应晚于开始时间')
    const match = { contains: q?.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } as const
    const filters: Prisma.InvocationWhereInput = {
      traceId: input.data.traceId,
      caller: input.data.caller,
      targetId: input.data.targetId,
      method,
      status,
      startedAt: { gte: from, lt: to },
      ...(q && {
        OR: [{ callerName: match }, { targetName: match }, { caller: match }, { targetId: match }],
      }),
    }
    return this.db.$transaction(
      async (tx) => {
        await roleOf(tx, spaceId, user.id)
        const { unobserved, redacted, hidden } = await accessFor(tx, spaceId, 'user:' + user.id)
        const visible = visibleInvocations(spaceId, unobserved)
        const related = input.data.relatedTo
          ? await relatedCalls(tx, visible, redacted, input.data.relatedTo)
          : undefined
        const task = related?.task
        const where = { ...filters, AND: related ? [visible.where, related.where] : visible.where }
        const total = await tx.invocation.count({ where })
        const items = await tx.invocation.findMany({
          where,
          select: { ...visible.select, taskId: !!task },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: [
            ...(sort === 'durationMs'
              ? [{ durationMs: { sort: order, nulls: 'last' as const } }]
              : []),
            { startedAt: order },
            { id: order },
          ],
        })
        return {
          items: (await withChanges(tx, spaceId, user.id, hidden, items)).map(
            ({ taskId, ...row }) => ({
              ...projectInvocation(row),
              ...(task && {
                sameTask:
                  row.targetId === task.targetId &&
                  row.caller === task.caller &&
                  taskId === task.taskId,
              }),
            }),
          ),
          total,
        }
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Get(':id')
  detail(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    const input = detailQuery.safeParse(query)
    if (!input.success) throw new BadRequestException('查询条件无效')
    const { after, limit } = input.data
    return this.db.$transaction(
      async (tx) => {
        await roleOf(tx, spaceId, user.id)
        const { unobserved, redacted, hidden } = await accessFor(tx, spaceId, 'user:' + user.id)
        const visible = visibleInvocations(spaceId, unobserved)
        // 同级关系会由 Prisma 并发读取。按顺序查询，共用同一事务连接和授权快照。
        const row = await tx.invocation.findUnique({
          where: { id, ...visible.where },
          select: { ...visible.select, ...bodyFields },
        })
        if (!row) throw new NotFoundException('找不到调用记录')
        const childInvocations = await tx.invocation.findMany({
          where: { ...visible.where, parentInvocationId: id },
          orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            targetName: true,
            startedAt: true,
            method: true,
            status: true,
            taskState: true,
          },
        })
        const [{ bodyRemoved, ...detail }] = await withChanges(tx, spaceId, user.id, hidden, [row])
        const snapshot = await invocationSnapshot(tx, spaceId, user.id, detail)
        const restricted = redacted.includes(row.targetId)
        const currentState = () =>
          restricted ? 'restricted' : bodyState({ bodyRemoved, bodyExpiresAt: row.bodyExpiresAt })
        const events =
          currentState() === 'available'
            ? await tx.invocationEvent.findMany({
                where: { invocationId: id, invocation: readable(), sequence: { gt: after } },
                orderBy: { sequence: 'asc' },
                take: limit + 1,
                omit: { invocationId: true },
              })
            : []
        const state = currentState()
        return {
          ...projectInvocation(detail),
          snapshot,
          childInvocations,
          bodyState: state,
          moreEvents: state === 'available' && events.length > limit,
          events:
            state !== 'available'
              ? []
              : events.slice(0, limit).map((e) => ({ ...e, payload: maskPayload(e.payload) })),
        }
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }
}
