import { randomUUID } from 'node:crypto'
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { origins } from './auth.js'
import { idle, leaseUntil, receivers } from './conversations.js'
import { personalCaller } from './credentials.js'
import { Database } from './database.js'
import { execute } from './gateway.js'
import { resolveTarget } from './gateway-route.js'
import type { PlaygroundConversation } from './generated/prisma/client.js'
import { finalizationGraceMs } from './observation.js'
import { eligible } from './service-health.js'

@Injectable()
export class PlaygroundRecovery implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(Database) private readonly db: Database) {}

  private timer?: NodeJS.Timeout
  private stopped = false

  onModuleInit() {
    void this.tick()
  }

  onModuleDestroy() {
    this.stopped = true
    clearTimeout(this.timer)
  }

  private async tick() {
    try {
      const ids = [...receivers.keys()]
      if (ids.length) {
        const active = await this.db.playgroundConversation.updateManyAndReturn({
          where: {
            receiverId: { in: ids },
            target: eligible,
            owner: { user: { disabled: false, mustChangePassword: false } },
          },
          data: { recoverAt: leaseUntil() },
          select: { receiverId: true },
        })
        const retained = new Set(active.map((r) => r.receiverId))
        for (const id of ids) if (!retained.has(id)) receivers.get(id)?.abort()
      }
      // 共享数据库的不同站点可能采用不同的上游访问策略，仅在同一站点接管。
      const due = await this.db.playgroundConversation.findMany({
        where: { receiverOrigin: origins[0], recoverAt: { lte: new Date() } },
        orderBy: { recoverAt: 'asc' },
        take: 10,
      })
      for (const row of due) {
        if (this.stopped) break
        void this.recover(row).catch(() => Logger.warn('在线体验任务恢复失败'))
      }
      // 各进程的总时限可能不同。程序调用没有会话租约，按原请求的截止时间收尾。
      await this.db.$executeRaw`
        UPDATE "Invocation"
          SET status='DISCONNECTED', failure='INTERRUPTED', "durationMs"=NULL,
              "finishedAt"=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
          WHERE id IN (
            SELECT id FROM "Invocation"
            WHERE status='RUNNING' AND "deadlineAt" < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
              - ${finalizationGraceMs} * INTERVAL '1 millisecond'
            ORDER BY "deadlineAt" LIMIT 50 FOR UPDATE SKIP LOCKED
          )`
    } catch {
      Logger.warn('网关调用恢复检查失败，将在下轮重试')
    } finally {
      if (!this.stopped) this.timer = setTimeout(() => void this.tick(), 2000)
    }
  }

  private async recover(row: PlaygroundConversation) {
    const { id, userId, spaceId, targetId, activeTaskId, receiverId, recoverAt } = row
    if (!receiverId) return
    // 和原接收者的续期以及其他实例互斥，网络请求不持有行锁。
    const claimed = await this.db.playgroundConversation.updateMany({
      where: { id, receiverId, receiverOrigin: origins[0], recoverAt },
      data: { recoverAt: leaseUntil() },
    })
    if (!claimed.count) return
    try {
      const previous = await this.db.invocation.findFirstOrThrow({
        where: { id: receiverId, conversationId: id },
        select: { method: true, status: true },
      })
      if (previous.status === 'RUNNING') {
        await this.db.invocation.updateMany({
          where: { id: receiverId, status: 'RUNNING' },
          data: {
            status: 'DISCONNECTED',
            failure: 'INTERRUPTED',
            finishedAt: new Date(),
            durationMs: null,
          },
        })
      }
      if (!activeTaskId || this.stopped) return
      const target = await this.db.$transaction(
        async (tx) => {
          const user = await tx.user.findUnique({
            where: { id: userId, disabled: false, mustChangePassword: false },
            select: { id: true, name: true },
          })
          if (!user) return null
          return resolveTarget(tx, spaceId, targetId, personalCaller(user, spaceId))
        },
        { isolationLevel: 'RepeatableRead' },
      )
      if (!target) return
      const subscribe =
        previous.method === 'GetTask' &&
        previous.status === 'OK' &&
        target.card.capabilities.streaming
      const method = subscribe ? 'SubscribeToTask' : 'GetTask'
      await execute(
        this.db,
        {
          binding: 'JSONRPC',
          version: '1.0',
          extensions: undefined,
          disconnected: new AbortController().signal,
          activate() {},
          async write() {},
          finish() {},
        },
        target,
        { jsonrpc: '2.0', id: randomUUID(), method, params: { id: activeTaskId } },
        { userId, conversation: id, recovering: receiverId },
      )
    } finally {
      // 未通过权限、任务归属或会话检查时，停止恢复，保留最后一次已确认的状态。
      await this.db.playgroundConversation.updateMany({
        where: { id, receiverId },
        data: { ...idle, execution: 'unknown' },
      })
    }
  }
}
