import { BadRequestException, NotFoundException } from '@nestjs/common'
import { adminLogsQuery, adminUsersQuery, auditActions } from '@shunhua/contracts'
import type { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'
import { adminWrite, audit } from './admin.js'
import { cleanAgent } from './identity.js'

const summary = {
  id: true,
  name: true,
  email: true,
  role: true,
  disabled: true,
  disabledReason: true,
  disabledUntil: true,
  departedAt: true,
  studentNo: true,
  department: true,
  affiliation: true,
  identityType: true,
  note: true,
  createdAt: true,
  lastLoginAt: true,
  mustChangePassword: true,
  emailVerified: true,
  _count: { select: { memberships: true, agents: true } },
} as const

function counts({ _count, ...user }: Prisma.UserGetPayload<{ select: typeof summary }>) {
  return { ...user, spaceCount: _count.memberships, agentCount: _count.agents }
}

function search(q: string) {
  return { contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } as const
}

export async function listUsers(db: Database, query: unknown, exportActor?: string) {
  const input = adminUsersQuery.safeParse(query)
  if (!input.success) throw new BadRequestException('用户查询条件无效')
  const { q, role, status, from, to, page, pageSize, sort, order } = input.data
  if (from && to && Date.parse(from) >= Date.parse(to))
    throw new BadRequestException('注册时间范围无效')
  const recent = { gte: new Date(Date.now() - 7 * 86400000) }
  const where: Prisma.UserWhereInput = {
    role,
    createdAt: { gte: from, lt: to },
    ...(status === 'departed'
      ? { departedAt: { not: null } }
      : status && { disabled: status === 'disabled', departedAt: null }),
  }
  if (q) {
    const term = search(q)
    where.OR = [
      { id: term },
      { name: term },
      { email: term },
      { studentNo: term },
      { department: term },
      { affiliation: term },
    ]
  }
  const orderBy: Prisma.UserOrderByWithRelationInput[] = [
    sort === 'lastLoginAt' ? { lastLoginAt: { sort: order, nulls: 'last' } } : { [sort]: order },
    { id: 'asc' },
  ]
  if (exportActor)
    return adminWrite(db, exportActor, async (tx) => {
      const users = await tx.user.findMany({
        where,
        orderBy,
        take: 10001,
        select: {
          name: true,
          email: true,
          role: true,
          studentNo: true,
          department: true,
          affiliation: true,
          identityType: true,
          createdAt: true,
          lastLoginAt: true,
          disabled: true,
          departedAt: true,
        },
      })
      if (users.length > 10000)
        throw new BadRequestException('单次最多导出 10,000 人，请缩小筛选范围')
      await audit(tx, exportActor, null, '导出用户', `共 ${users.length} 人`)
      return users
    })
  const [users, total, all, disabled, departed, loggedIn, created] = await db.$transaction(
    [
      db.user.findMany({
        where,
        select: summary,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.user.count({ where }),
      db.user.count(),
      db.user.count({ where: { disabled: true, departedAt: null } }),
      db.user.count({ where: { departedAt: { not: null } } }),
      db.user.count({ where: { lastLoginAt: recent } }),
      db.user.count({ where: { createdAt: recent } }),
    ],
    { isolationLevel: 'RepeatableRead' },
  )
  return {
    items: users.map(counts),
    total,
    stats: {
      total: all,
      disabled,
      active: all - disabled - departed,
      recent: loggedIn,
      created,
      departed,
    },
  }
}

export async function userDetail(db: Database, id: string) {
  const space = { select: { name: true } }
  const user = await db.user.findUnique({
    where: { id },
    select: {
      ...summary,
      memberships: {
        orderBy: { joinedAt: 'asc' },
        select: {
          spaceId: true,
          space,
          role: true,
          joinedAt: true,
          keyCreatedAt: true,
          keyUsedAt: true,
          keyExpiresAt: true,
        },
      },
      agents: {
        orderBy: { name: 'asc' },
        select: { spaceId: true, space, id: true, name: true, disabled: true },
      },
      sessions: {
        where: { expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, ipAddress: true, userAgent: true, createdAt: true, expiresAt: true },
      },
    },
  })
  if (!user) throw new NotFoundException('用户不存在')
  const { memberships, agents, sessions, ...base } = user
  return {
    ...counts(base),
    memberships: memberships.map(({ spaceId, space, role, joinedAt }) => ({
      spaceId,
      spaceName: space.name,
      role,
      joinedAt,
    })),
    agents: agents.map(({ space, ...agent }) => ({ ...agent, spaceName: space.name })),
    sessions: sessions.map((session) => ({ ...session, userAgent: cleanAgent(session.userAgent) })),
    keys: memberships
      .filter((entry) => entry.keyCreatedAt)
      .map(({ spaceId, space, keyCreatedAt, keyUsedAt, keyExpiresAt }) => ({
        spaceId,
        spaceName: space.name,
        keyCreatedAt,
        keyUsedAt,
        keyExpiresAt,
      })),
  }
}

export async function logs(db: Database, query: unknown) {
  const input = adminLogsQuery.safeParse(query)
  if (!input.success) throw new BadRequestException('日志查询条件无效')
  const { kind, userId, q, page, pageSize } = input.data
  const paging = {
    orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  }
  return db.$transaction(
    async (tx) => {
      if (kind === 'login') {
        const where: Prisma.LoginLogWhereInput = { userId }
        if (q) {
          const term = search(q)
          where.OR = [{ email: term }, { ipAddress: term }, { userAgent: term }]
        }
        const items = await tx.loginLog.findMany({ where, ...paging })
        return { items, total: await tx.loginLog.count({ where }) }
      }
      const where: Prisma.AdminLogWhereInput = {}
      if (userId) where.OR = [{ actorId: userId }, { targetId: userId }]
      if (q) {
        const term = search(q)
        const actions = Object.entries(auditActions)
          .filter(([, label]) => label.toLowerCase().includes(q.toLowerCase()))
          .map(([key]) => key)
        where.AND = {
          OR: [
            { actorId: term },
            { targetId: term },
            { action: term },
            { action: { in: actions } },
            { detail: term },
            { reason: term },
          ],
        }
      }
      const rows = await tx.adminLog.findMany({ where, ...paging })
      const ids = rows.flatMap(({ actorId, targetId }) =>
        targetId ? [actorId, targetId] : [actorId],
      )
      const users = await tx.user.findMany({
        where: { id: { in: [...new Set(ids)] } },
        select: { id: true, email: true },
      })
      const emails = new Map(users.map((user) => [user.id, user.email]))
      return {
        items: rows.map((row) => ({
          ...row,
          actorEmail: emails.get(row.actorId) ?? null,
          targetEmail: row.targetId ? (emails.get(row.targetId) ?? null) : null,
        })),
        total: await tx.adminLog.count({ where }),
      }
    },
    { isolationLevel: 'RepeatableRead' },
  )
}
