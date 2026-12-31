import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common'
import { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'

type Deadline = { bodyRemoved: boolean; bodyExpiresAt: Date | null }

export const bodyFields = { bodyRemoved: true, bodyExpiresAt: true } as const
export function bodyState({ bodyRemoved, bodyExpiresAt }: Deadline) {
  if (bodyExpiresAt)
    return bodyRemoved || bodyExpiresAt.getTime() <= Date.now() ? 'expired' : 'available'
  return bodyRemoved ? 'metadata' : 'available'
}

// 读取不以清理任务的调度时间为准。投影前用 bodyState 再检查一次。
export const readable = (now = new Date()) => ({
  bodyRemoved: false,
  OR: [{ bodyExpiresAt: null }, { bodyExpiresAt: { gt: now } }],
})

// 与管理端的空间写锁互斥，仅持有到调用登记提交。
export async function retentionFor(tx: Prisma.TransactionClient, spaceId: string) {
  const [space] = await tx.$queryRaw<{ retentionSeconds: number | null }[]>`
    SELECT "retentionSeconds" FROM "Space" WHERE id=${spaceId} FOR SHARE`
  if (!space) throw new NotFoundException('空间不存在')
  const seconds = space.retentionSeconds
  const startedAt = new Date()
  return {
    startedAt,
    bodyRemoved: seconds === 0,
    bodyExpiresAt: seconds ? new Date(startedAt.getTime() + 1000 * seconds) : null,
  }
}

export async function changeRetention(
  tx: Prisma.TransactionClient,
  spaceId: string,
  seconds: number | null,
  revision: number,
) {
  const { count } = await tx.space.updateMany({
    where: { id: spaceId, accessRevision: revision },
    data: { retentionSeconds: seconds, accessRevision: { increment: 1 } },
  })
  if (!count) throw new ConflictException('空间设置已变化，请重新打开窗口核对留存期限')
  // 期限是采集时对调用方的承诺。放宽策略不能让已收集的数据留得更久。
  if (seconds !== null) {
    await tx.$executeRaw`
      UPDATE "Invocation" SET "bodyExpiresAt" = "startedAt" + ${seconds} * interval '1 second'
      WHERE "spaceId" = ${spaceId} AND NOT "bodyRemoved"
        AND ("bodyExpiresAt" IS NULL OR "bodyExpiresAt" > "startedAt" + ${seconds} * interval '1 second')`
    await tx.$executeRaw`
      UPDATE "PlaygroundConversation" SET "titleExpiresAt" = "createdAt" + ${seconds} * interval '1 second'
      WHERE "spaceId" = ${spaceId} AND title <> ''
        AND ("titleExpiresAt" IS NULL OR "titleExpiresAt" > "createdAt" + ${seconds} * interval '1 second')`
  }
  return { retentionSeconds: seconds, revision: revision + 1 }
}

const batch = 50

@Injectable()
export class BodyRetention implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(Database) private readonly db: Database) {}

  private timer?: NodeJS.Timeout
  private stopped = false

  onModuleInit() {
    void this.clean()
  }

  onModuleDestroy() {
    this.stopped = true
    clearTimeout(this.timer)
  }

  private async clean() {
    let pending = false
    try {
      const now = new Date()
      const titles = await this.db.$executeRaw`
        UPDATE "PlaygroundConversation" SET title = '' WHERE id IN (
          SELECT id FROM "PlaygroundConversation" WHERE title <> '' AND "titleExpiresAt" <= ${now}
          ORDER BY "titleExpiresAt" LIMIT ${batch} FOR UPDATE SKIP LOCKED
        )`
      const count = await this.db.$transaction(async (tx) => {
        const due = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Invocation" WHERE NOT "bodyRemoved" AND "bodyExpiresAt" <= ${now}
          ORDER BY "bodyExpiresAt" LIMIT ${batch} FOR UPDATE SKIP LOCKED`
        if (!due.length) return 0
        const ids = { in: due.map((row) => row.id) }
        await tx.invocationEvent.updateMany({ where: { invocationId: ids }, data: { payload: {} } })
        await tx.invocation.updateMany({ where: { id: ids }, data: { bodyRemoved: true } })
        return due.length
      })
      pending = count === batch || titles === batch
    } catch {
      Logger.warn('通信正文清理失败，将在下轮重试')
    } finally {
      if (!this.stopped) this.timer = setTimeout(() => void this.clean(), pending ? 100 : 5000)
    }
  }
}
