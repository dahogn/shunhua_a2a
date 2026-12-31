import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { privateGatewayValue } from '@shunhua/a2a'
import { discoveryQuery, joinSpace, spaceListing, type SpaceDiscovery } from '@shunhua/contracts'
import { accessFor } from './access.js'
import type { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'
import { eligible } from './service-health.js'

type Tx = Prisma.TransactionClient

export function checkSpaceText(...fields: string[]) {
  if (fields.some((value) => privateGatewayValue.test(value)))
    throw new BadRequestException('空间名称、简介和申请说明不能包含密钥')
}

// 下列写操作由调用方先取得空间行锁。关闭展示后旧申请不能随重新展示而恢复。
export async function updateListing(tx: Tx, spaceId: string, body: unknown) {
  const input = spaceListing.safeParse(body)
  if (!input.success) throw new BadRequestException('请检查展示设置，空间简介最多 160 个字符')
  const { listed, description, listingRevision } = input.data
  const space = await tx.space.findUnique({
    where: { id: spaceId, listingRevision },
    select: { name: true },
  })
  if (!space) throw new ConflictException('空间展示信息已变化，请重新打开并核对')
  checkSpaceText(description, listed ? space.name : '')
  await tx.space.update({
    where: { id: spaceId },
    data: { listed, description, listingRevision: { increment: 1 } },
    select: { id: true },
  })
  if (!listed) await tx.spaceJoinRequest.deleteMany({ where: { spaceId } })
}

export async function requireActiveUser(tx: Tx, userId: string) {
  // 停用、离职均先对目标账号取 FOR UPDATE。与治理操作对管理员的锁兼容。
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "User" WHERE id = ${userId}
      AND NOT disabled AND "departedAt" IS NULL FOR KEY SHARE`
  if (!rows.length) throw new ConflictException('该账号不可用，无法加入空间')
}

export async function requestJoin(tx: Tx, spaceId: string, userId: string, body: unknown) {
  const input = joinSpace.safeParse(body === undefined ? {} : body)
  if (!input.success) throw new BadRequestException('申请说明最多 200 个字符')
  const note = input.data.note ?? ''
  checkSpaceText(note)
  const space = await tx.space.findUnique({
    where: { id: spaceId, listed: true },
    select: { id: true },
  })
  if (!space) throw new NotFoundException('空间不存在')
  await requireActiveUser(tx, userId)
  const where = { spaceId_userId: { spaceId, userId } }
  if (await tx.spaceMember.findUnique({ where, select: { userId: true } }))
    throw new ConflictException('该用户已在空间内')
  if (await tx.invitation.findUnique({ where }))
    throw new ConflictException('你已收到邀请，请在空间邀请中处理')
  const previous = await tx.spaceJoinRequest.findUnique({ where, select: { rejected: true } })
  if (previous && !previous.rejected) throw new ConflictException('申请正在审核中')
  // 重新申请使用新 ID，已打开的审核窗口只能处理当时的申请。
  if (previous) await tx.spaceJoinRequest.delete({ where })
  return tx.spaceJoinRequest.create({ data: { spaceId, userId, note }, select: { id: true } })
}

export async function reviewRequest(tx: Tx, spaceId: string, id: string, approve: boolean) {
  const where = { id, spaceId, rejected: false }
  if (!approve) {
    const result = await tx.spaceJoinRequest.updateMany({
      where,
      data: { rejected: true, note: '' },
    })
    if (!result.count) throw new NotFoundException('加入申请不存在或已处理')
    return
  }
  const request = await tx.spaceJoinRequest.findUnique({
    where,
    select: { userId: true },
  })
  if (!request) throw new NotFoundException('加入申请不存在或已处理')
  const { userId } = request
  await requireActiveUser(tx, userId)
  const removed = await tx.spaceJoinRequest.deleteMany({ where })
  if (!removed.count) throw new NotFoundException('加入申请不存在或已处理')
  await tx.spaceMember.create({
    data: { spaceId, userId, role: 'MEMBER' },
    select: { userId: true },
  })
}

const preview = {
  id: true,
  name: true,
  members: { where: { role: 'OWNER' }, select: { user: { select: { name: true } } } },
} as const

function spacePreview(
  { id, name, members }: Prisma.SpaceGetPayload<{ select: typeof preview }>,
  counts: Map<string, number>,
) {
  const owner = members[0]?.user.name
  const ownerName = owner && !privateGatewayValue.test(owner) ? owner : null
  return { id, name, ownerName, agentCount: counts.get(id) ?? 0 }
}

// 与空间概览共用发现权限。Agent ID 全局唯一，可按一批空间排除隐藏的目标。
async function agentCounts(tx: Tx, ids: string[], caller: string) {
  if (!ids.length) return new Map<string, number>()
  const spaceId = { in: ids }
  const { hidden } = await accessFor(tx, spaceId, caller)
  const groups = await tx.agent.groupBy({
    by: ['spaceId'],
    where: { spaceId, ...eligible, id: { notIn: hidden } },
    _count: true,
  })
  return new Map(groups.map((group) => [group.spaceId, group._count]))
}

export function discoverSpaces(
  db: Database,
  userId: string,
  query: unknown,
): Promise<SpaceDiscovery> {
  const input = discoveryQuery.safeParse(query)
  if (!input.success) throw new BadRequestException('空间搜索条件无效')
  const { q, scope } = input.data
  const search: Prisma.SpaceWhereInput = {}
  if (q) {
    const term = { contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } as const
    search.OR = [
      { name: term },
      { description: term },
      { members: { some: { role: 'OWNER', user: { name: term } } } },
    ]
  }
  const where: Prisma.SpaceWhereInput = {
    ...search,
    listed: true,
    members: { none: { userId } },
    invitations: { none: { userId } },
    ...(scope === 'requests' && { joinRequests: { some: { userId } } }),
  }
  return db.$transaction(
    async (tx) => {
      const pageSize = 12
      const total = await tx.space.count({ where })
      const page = Math.min(input.data.page, Math.max(1, Math.ceil(total / pageSize)))
      const spaces = await tx.space.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: pageSize,
        skip: (page - 1) * pageSize,
        select: {
          ...preview,
          description: true,
          joinRequests: { where: { userId }, select: { id: true, rejected: true } },
        },
      })
      const joined = await tx.spaceMember.findMany({
        where: { userId, space: search },
        orderBy: [{ joinedAt: 'desc' }, { spaceId: 'desc' }],
        select: { role: true, space: { select: { ...preview, listed: true } } },
      })
      const shared = await agentCounts(
        tx,
        spaces.map((s) => s.id),
        '*',
      )
      const personal = await agentCounts(
        tx,
        joined.map((m) => m.space.id),
        'user:' + userId,
      )
      return {
        joined: joined.map(({ space, role }) => ({
          ...spacePreview(space, personal),
          role,
          listed: space.listed,
        })),
        items: spaces.map(({ joinRequests, ...space }) => ({
          ...spacePreview(space, shared),
          description: space.description,
          request: joinRequests[0] ?? null,
        })),
        total,
        page,
        pageSize,
      }
    },
    { isolationLevel: 'RepeatableRead' },
  )
}
