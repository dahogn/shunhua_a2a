import { NotFoundException } from '@nestjs/common'
import type { AgentChange, AgentChangePage, CardSnapshot } from '@shunhua/contracts'
import type { Prisma, AgentChange as Row } from './generated/prisma/client.js'
import { accessFor } from './access.js'

// 仅负责人能预览未发布的技能名称和输入输出值。历史接口不投影原始卡片或指纹。
const omit = { snapshot: true, fingerprint: true } as const
function present(row: Omit<Row, keyof typeof omit>, manager = false): AgentChange {
  const differences = row.differences as AgentChange['differences']
  const unpublished = !manager && !row.syncedAt && row.kind === 'changed'
  return {
    id: row.id,
    targetId: row.targetId,
    targetName: row.targetName,
    detectedAt: row.detectedAt.toISOString(),
    syncedAt: row.syncedAt?.toISOString() ?? null,
    supersededAt: row.supersededAt?.toISOString() ?? null,
    kind: row.kind as AgentChange['kind'],
    version: unpublished ? '' : row.version,
    previousVersion:
      unpublished || (row.kind === 'restored' && !manager) ? null : row.previousVersion,
    risky: row.risky,
    differences: unpublished ? differences.map(({ field }) => ({ field })) : differences,
  }
}

// 调用本身按观测授权保留。变更包含卡片信息，额外核对当前服务是否仍向该成员发布。
async function sources(
  tx: Prisma.TransactionClient,
  spaceId: string,
  userId: string,
  ids: string[],
) {
  if (!ids.length) return new Map<string, boolean>()
  const agents = await tx.agent.findMany({
    where: {
      spaceId,
      id: { in: [...new Set(ids)] },
      OR: [{ managerId: userId }, { disabled: false, syncedAt: { not: null } }],
    },
    select: { id: true, managerId: true },
  })
  return new Map(agents.map((agent) => [agent.id, agent.managerId === userId]))
}

export async function changeHistory(
  tx: Prisma.TransactionClient,
  spaceId: string,
  userId: string,
  targetId: string,
  page: number,
): Promise<AgentChangePage> {
  const access = await accessFor(tx, spaceId, 'user:' + userId, targetId)
  const rule = access.rule(targetId)
  const manager = (await sources(tx, spaceId, userId, [targetId])).get(targetId)
  if (manager === undefined || (!manager && (!rule.discover || !rule.observe)))
    throw new NotFoundException()
  const where = { spaceId, targetId }
  const total = await tx.agentChange.count({ where })
  const rows = await tx.agentChange.findMany({
    where,
    omit,
    orderBy: [{ detectedAt: 'desc' }, { id: 'desc' }],
    skip: 20 * (page - 1),
    take: 20,
  })
  return { items: rows.map((row) => present(row, manager)), total }
}

export async function timelineChanges(
  tx: Prisma.TransactionClient,
  spaceId: string,
  userId: string,
  from: Date,
  to: Date,
): Promise<AgentChange[]> {
  const { hidden, unobserved } = await accessFor(tx, spaceId, 'user:' + userId)
  const rows = await tx.agentChange.findMany({
    omit,
    where: {
      spaceId,
      targetId: { notIn: [...hidden, ...unobserved] },
      kind: { not: 'initial' },
      detectedAt: { gte: from, lt: to },
    },
    orderBy: [{ detectedAt: 'asc' }, { id: 'asc' }],
  })
  const available = await sources(
    tx,
    spaceId,
    userId,
    rows.map((r) => r.targetId),
  )
  return rows
    .filter((row) => available.has(row.targetId))
    .map((row) => present(row, available.get(row.targetId)))
}

// 一页内重复调用同一快照只查一次。不可用当前 Agent 的版本回填历史调用。
export async function withChanges<
  T extends {
    targetId: string
    changeId: string | null
    agentVersion: string | null
    snapshotId: string | null
  },
>(tx: Prisma.TransactionClient, spaceId: string, userId: string, hidden: string[], rows: T[]) {
  const blocked = new Set(hidden)
  const ids = new Set(
    rows.flatMap((r) => (r.changeId && !blocked.has(r.targetId) ? [r.changeId] : [])),
  )
  const changes = ids.size
    ? await tx.agentChange.findMany({ where: { spaceId, id: { in: [...ids] } }, omit })
    : []
  const available = await sources(
    tx,
    spaceId,
    userId,
    changes.map((c) => c.targetId),
  )
  const byId = new Map(
    changes
      .filter((c) => available.has(c.targetId))
      .map((change) => [change.id, present(change, available.get(change.targetId))]),
  )
  return rows.map(({ changeId, ...row }) => {
    if (blocked.has(row.targetId)) return { ...row, agentVersion: null, snapshotId: null }
    const change = changeId && byId.get(changeId)
    return change && change.targetId === row.targetId ? { ...row, change } : row
  })
}

export async function invocationSnapshot(
  tx: Prisma.TransactionClient,
  spaceId: string,
  userId: string,
  { targetId, snapshotId }: { targetId: string; snapshotId: string | null },
): Promise<CardSnapshot | null> {
  if (!snapshotId || !(await sources(tx, spaceId, userId, [targetId])).has(targetId)) return null
  const row = await tx.agentChange.findUnique({
    where: { id: snapshotId, spaceId, targetId, syncedAt: { not: null } },
    select: { snapshot: true },
  })
  return (row?.snapshot as CardSnapshot | undefined) ?? null
}
