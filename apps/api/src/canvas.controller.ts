import { EventEmitter, once } from 'node:events'
import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Query,
  Res,
  UseGuards,
  Logger,
} from '@nestjs/common'
import { canvasQuery, type CanvasCall, type PlatformUser } from '@shunhua/contracts'
import type { Response } from 'express'
import postgres from 'postgres'
import { accessFor } from './access.js'
import { timelineChanges } from './agent-changes.js'
import { Auth, Viewer, ViewerSession } from './auth.js'
import { activity, topology } from './canvas.js'
import { Database } from './database.js'
import { databaseUrl } from './database-url.js'
import { roleOf } from './spaces.controller.js'

function timeRange(query: unknown) {
  const input = canvasQuery.safeParse(query)
  if (!input.success) throw new BadRequestException('画布时间范围无效')
  const from = Date.parse(input.data.from)
  const to = input.data.to ? Date.parse(input.data.to) : undefined
  if (to !== undefined && to <= from) throw new BadRequestException('结束时间应晚于开始时间')
  return { from, to }
}

@Controller('spaces/:spaceId/canvas')
@UseGuards(Auth)
export class CanvasController {
  private readonly sql = postgres(databaseUrl)
  private readonly events = new EventEmitter().setMaxListeners(0)

  constructor(@Inject(Database) private readonly db: Database) {}

  async onModuleInit() {
    await this.sql.listen(
      'invocations',
      (payload) => {
        const [space, id] = JSON.parse(payload)
        this.events.emit(space, id)
      },
      () => this.events.emit('snapshot'),
    )
  }

  async onModuleDestroy() {
    await this.sql.end()
  }

  @Get('changes')
  changes(
    @Param('spaceId') spaceId: string,
    @Viewer() user: PlatformUser,
    @Query() query: unknown,
  ) {
    return this.db.$transaction(
      async (tx) => {
        await roleOf(tx, spaceId, user.id)
        const { from, to } = timeRange(query)
        if (to === undefined) throw new BadRequestException('画布时间范围无效')
        return timelineChanges(tx, spaceId, user.id, new Date(from), new Date(to))
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Get('activity')
  distribution(
    @Param('spaceId') spaceId: string,
    @Viewer() user: PlatformUser,
    @Query() query: unknown,
  ) {
    return this.db.$transaction(
      async (tx) => {
        await roleOf(tx, spaceId, user.id)
        return activity(tx, spaceId, user.id, query)
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Get()
  async subscribe(
    @Param('spaceId') spaceId: string,
    @Viewer() user: PlatformUser,
    @ViewerSession() session: string,
    @Query() query: unknown,
    @Res() res: Response,
  ) {
    const { access, accessRevision } = await this.db.$transaction(
      async (tx) => {
        const space = await tx.space.findFirst({
          where: { id: spaceId, members: { some: { userId: user.id } } },
          select: { accessRevision: true },
        })
        if (!space) throw new ForbiddenException('你不是该空间的成员')
        const { unobserved, redacted } = await accessFor(tx, spaceId, 'user:' + user.id)
        return { ...space, access: { unobserved, redacted } }
      },
      { isolationLevel: 'RepeatableRead' },
    )
    const { from, to } = timeRange(query)
    const seen = new Map<string, number>()
    if (res.destroyed) return
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    })
    res.write('retry: 1500\n\n')
    let pending = new Set<string>()
    let reset = true
    let busy = false
    const flush = async () => {
      if (busy || res.destroyed || res.writableEnded) return
      busy = true
      try {
        let after: CanvasCall | undefined
        do {
          // 分页期间积累通知，在最后一页后补齐已读行的变化和迟提交的调用。
          if (reset) after = undefined
          const batch = reset || after ? new Set<string>() : pending
          const dirty = reset || after || pending.size > 0
          if (!after) pending = new Set()
          reset = false
          const update = dirty
            ? await topology(this.db, spaceId, batch, from, to, seen, user.id, access, after)
            : undefined
          // 发送前核对登录会话及同一版本的权限，变权时让客户端清空旧快照、重新订阅。
          const member = await this.db.spaceMember.findFirst({
            where: {
              spaceId,
              userId: user.id,
              space: { accessRevision },
              user: {
                disabled: false,
                sessions: { some: { id: session, expiresAt: { gt: new Date() } } },
              },
            },
            select: { spaceId: true },
          })
          if (res.destroyed) return
          if (!member) {
            res.end('event: revoked\ndata: {}\n\n')
            return
          }
          // 被过滤的增量对客户端保持静默，避免从事件频率推断其他调用。
          if (update && batch.size && !update.calls.length) continue
          after = update?.more ? update.calls.at(-1) : undefined
          const packet = update?.snapshot ? { ...update, accessRevision } : update
          if (!res.write(packet ? 'data: ' + JSON.stringify(packet) + '\n\n' : ': heartbeat\n\n')) {
            await once(res, 'drain', { signal: AbortSignal.timeout(5000) })
          }
        } while (reset || after || pending.size)
      } catch {
        Logger.warn('画布读取失败，关闭订阅等待重连')
        res.end()
      } finally {
        busy = false
      }
    }
    let timer: NodeJS.Timeout | undefined
    const change = (id: string) => {
      if (reset || (to !== undefined && to <= Date.now() && !busy && !seen.has(id))) return
      pending.add(id)
      if (pending.size > 500) reset = true
      timer ??= setTimeout(() => {
        timer = undefined
        if (reset || pending.size) void flush()
      }, 60)
    }
    const refresh = () => {
      reset = true
      void flush()
    }
    this.events.on(spaceId, change)
    this.events.on('snapshot', refresh)
    const heartbeat = setInterval(() => void flush(), 2000)
    res.once('close', () => {
      this.events.off(spaceId, change)
      this.events.off('snapshot', refresh)
      clearInterval(heartbeat)
      clearTimeout(timer)
    })
    await flush()
  }
}
