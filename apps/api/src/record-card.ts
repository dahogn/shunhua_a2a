import type { Card } from '@shunhua/a2a'
import type { AgentChange, ChangePreview } from '@shunhua/contracts'
import type { Prisma } from './generated/prisma/client.js'
import { cardSnapshot, compareCards, fingerprint, type CardState } from './card-difference.js'
import { savedAccess } from './server-card.js'

type Stored = {
  id: string
  card: Prisma.JsonValue
  syncedAt: Date | null
  cardUrl: string | null
  restrictedSkills?: string[]
  extendedUrl?: string | null
  upstreamCipher?: string | null
  cardAuthenticated?: boolean
}

export function storedCard(row?: Stored): CardState | undefined {
  if (row?.card && row.syncedAt)
    return {
      card: row.card as Card,
      cardUrl: row.cardUrl,
      restrictedSkills: row.restrictedSkills,
      extendedRoute:
        row.extendedUrl && row.upstreamCipher
          ? savedAccess(row.id, {
              card: row.card,
              cardUrl: row.cardUrl,
              extendedUrl: row.extendedUrl,
              upstreamCipher: row.upstreamCipher,
              cardAuthenticated: !!row.cardAuthenticated,
            })?.extendedRoute
          : undefined,
    }
}

// 发布在写入 Agent 的事务中调用。探测在网络返回后才锁行，丢弃已经过期的结果。
export async function recordCard(
  tx: Prisma.TransactionClient,
  id: string,
  previous?: Stored,
  probe?: { state: CardState; lastChangeId: string | null },
) {
  if (probe) await tx.$queryRaw`SELECT id FROM "Agent" WHERE id = ${id} FOR UPDATE`
  const row = await tx.agent.findUnique({
    where: { id },
    select: {
      id: true,
      spaceId: true,
      card: true,
      cardUrl: true,
      extendedUrl: true,
      upstreamCipher: true,
      cardAuthenticated: true,
      disabled: true,
      restrictedSkills: true,
      syncedAt: true,
      snapshotId: true,
      lastChangeId: true,
    },
  })
  if (!row?.card || !row.syncedAt) return
  if (
    probe &&
    (row.disabled ||
      previous?.syncedAt?.getTime() !== row.syncedAt.getTime() ||
      probe.lastChangeId !== row.lastChangeId)
  )
    return
  const published = storedCard(previous)
  const next = probe?.state ?? storedCard(row)!
  const now = probe ? new Date() : row.syncedAt
  const scope = { spaceId: row.spaceId, targetId: id }
  let snapshotId = row.snapshotId
  let lastChangeId = row.lastChangeId

  async function create(
    kind: AgentChange['kind'],
    state: CardState,
    at: Date,
    diff?: ChangePreview,
  ) {
    const event = await tx.agentChange.create({
      data: {
        ...scope,
        kind,
        targetName: published?.card.name ?? state.card.name,
        detectedAt: at,
        syncedAt: kind === 'initial' || !probe ? at : null,
        snapshot:
          kind === 'initial' || (kind === 'changed' && !probe) ? cardSnapshot(state) : undefined,
        fingerprint: fingerprint(state),
        version: state.card.version,
        previousVersion: diff?.previousVersion,
        risky: diff?.risky ?? false,
        differences: diff?.differences ?? [],
      },
      select: { id: true },
    })
    return event.id
  }

  if (!snapshotId) {
    snapshotId = await create('initial', published ?? next, previous?.syncedAt ?? row.syncedAt)
  }
  const latest =
    lastChangeId && lastChangeId !== snapshotId
      ? await tx.agentChange.findUnique({ where: { id: lastChangeId, ...scope } })
      : null
  const pending =
    latest?.kind === 'changed' && !latest.syncedAt && !latest.supersededAt ? latest : null
  const signature = fingerprint(next)
  const prior =
    !published && row.snapshotId
      ? await tx.agentChange.findUnique({ where: { id: row.snapshotId, ...scope } })
      : null
  const delta = published ? compareCards(published, next) : undefined
  if (pending?.fingerprint === signature) {
    if (probe) return
    // 保留第一次检测时间。调用以当时的 snapshotId 区分确认前后。
    await tx.agentChange.update({
      where: { id: pending.id },
      data: { syncedAt: now, snapshot: cardSnapshot(next) },
    })
    snapshotId = pending.id
  } else {
    if (pending)
      await tx.agentChange.update({ where: { id: pending.id }, data: { supersededAt: now } })
    if (delta?.differences.length || (prior && prior.fingerprint !== signature)) {
      lastChangeId = await create(
        'changed',
        next,
        now,
        delta ?? {
          previousVersion: prior!.version,
          version: next.card.version,
          differences: [{ field: 'auth' }],
          risky: true,
        },
      )
      if (!probe) snapshotId = lastChangeId
    } else if (pending) {
      lastChangeId = await create('restored', next, now, {
        previousVersion: pending.version,
        version: next.card.version,
        risky: false,
        differences: [],
      })
    }
  }
  if (snapshotId !== row.snapshotId || lastChangeId !== row.lastChangeId)
    await tx.agent.update({
      where: { id },
      data: { snapshotId, lastChangeId },
      select: { id: true },
    })
}
