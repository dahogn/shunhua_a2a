import { ForbiddenException, NotFoundException } from '@nestjs/common'
import type { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'
import { roleOf, writeSpace } from './spaces.controller.js'

export async function managedAgent(
  tx: Prisma.TransactionClient,
  spaceId: string,
  id: string,
  userId: string,
) {
  await roleOf(tx, spaceId, userId)
  const agent = await tx.agent.findUnique({
    where: { id, spaceId },
    select: {
      id: true,
      managerId: true,
      connectorHash: true,
      disabled: true,
      client: true,
      cardUrl: true,
      syncedAt: true,
      card: true,
      restrictedSkills: true,
      inputForms: true,
      upstreamCipher: true,
      cardAuthenticated: true,
      extendedUrl: true,
    },
  })
  if (!agent) throw new NotFoundException('智能体不存在')
  if (agent.managerId !== userId) throw new ForbiddenException('仅当前负责人可修改配置')
  return agent
}

export function changeAgent<T>(
  db: Database,
  spaceId: string,
  id: string,
  userId: string,
  change: (
    tx: Prisma.TransactionClient,
    agent: Awaited<ReturnType<typeof managedAgent>>,
  ) => Promise<T>,
) {
  return writeSpace(db, spaceId, async (tx) => {
    const agent = await managedAgent(tx, spaceId, id, userId)
    return change(tx, agent)
  })
}
