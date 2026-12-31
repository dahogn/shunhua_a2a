import { ForbiddenException } from '@nestjs/common'
import type { auditActions } from '@shunhua/contracts'
import type { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'

type Tx = Prisma.TransactionClient

// 所有账号治理写入按同一顺序锁定管理员，再检查操作者。并发相互降级时，
// 后取得锁的一方必须仍有权限，且无法移除自己的管理员身份。
export function adminWrite<T>(db: Database, actorId: string, action: (tx: Tx) => Promise<T>) {
  return db.$transaction(async (tx) => {
    // 保持治理写入互斥，同时允许已持有空间锁的事务核验成员外键。
    await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN' ORDER BY id FOR NO KEY UPDATE`
    const actor = await tx.user.findFirst({
      where: {
        id: actorId,
        role: 'ADMIN',
        disabled: false,
        departedAt: null,
        mustChangePassword: false,
      },
      select: { id: true },
    })
    if (!actor) throw new ForbiddenException('需要平台管理员权限')
    return action(tx)
  })
}

export function audit(
  tx: Tx,
  actorId: string,
  targetId: string | null,
  action: keyof typeof auditActions,
  detail?: string,
  reason?: string,
) {
  return tx.adminLog.create({
    data: { actorId, targetId, action, detail, reason },
    select: { id: true },
  })
}
