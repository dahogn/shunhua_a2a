import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common'
import {
  changeRole,
  createSpace,
  retentionPolicy,
  invocationQuery,
  spaceName,
  inviteMember,
  type PlatformUser,
  type Roster,
  type SpaceDeletionPreview,
  type SpaceRole,
} from '@shunhua/contracts'
import { accessFor, capabilities, removeSubject } from './access.js'
import { Auth, profile, Viewer } from './auth.js'
import { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'
import { projectInvocation, visibleInvocations } from './invocation-scope.js'
import { withChanges } from './agent-changes.js'
import { finalizationGraceMs } from './observation.js'
import { audit } from './admin.js'
import { changeRetention } from './retention.js'
import { eligible } from './service-health.js'
import {
  checkSpaceText,
  discoverSpaces,
  requestJoin,
  requireActiveUser,
  reviewRequest,
  updateListing,
} from './space-discovery.js'

type Tx = Prisma.TransactionClient
const membership = (spaceId: string, userId: string) => ({ spaceId_userId: { spaceId, userId } })

function readName(body: unknown) {
  const input = spaceName.safeParse(body)
  if (!input.success) throw new BadRequestException('请输入 1 至 64 个字符的单行空间名称')
  return input.data.name
}

export async function roleOf(tx: Tx, spaceId: string, userId: string) {
  const member = await tx.spaceMember.findUnique({
    where: membership(spaceId, userId),
    select: { role: true },
  })
  if (!member) throw new ForbiddenException('你不是该空间的成员')
  return member.role
}

// 成员变更、智能体接管及凭证写入共用空间锁，在锁内核对当前权限。
export function writeSpace<T>(db: Database, spaceId: string, action: (tx: Tx) => Promise<T>) {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM "Space" WHERE id = ${spaceId} FOR UPDATE`
    if (!rows.length) throw new NotFoundException('空间不存在')
    return action(tx)
  })
}

@Controller('spaces')
@UseGuards(Auth)
export class SpacesController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Post()
  create(@Viewer() user: PlatformUser, @Body() body: unknown) {
    const input = createSpace.safeParse(body)
    if (!input.success) {
      if (input.error.issues.some((issue) => issue.path[0] === 'name'))
        throw new BadRequestException('请输入 1 至 64 个字符的单行空间名称')
      throw new BadRequestException('请检查展示设置，空间简介最多 160 个字符')
    }
    checkSpaceText(input.data.name, input.data.description ?? '')
    return this.db.$transaction(async (tx) => {
      await requireActiveUser(tx, user.id)
      return tx.space.create({
        data: { ...input.data, members: { create: { userId: user.id, role: 'OWNER' } } },
        select: { id: true, name: true },
      })
    })
  }

  @Get('discover')
  discover(@Viewer() user: PlatformUser, @Query() query: unknown) {
    return discoverSpaces(this.db, user.id, query)
  }

  @Get(':spaceId/summary')
  summary(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Query('from') from: unknown,
  ) {
    const start = invocationQuery.shape.from.safeParse(from)
    if (!start.success || !start.data) throw new BadRequestException('请指定统计起点')
    return this.db.$transaction(
      async (tx) => {
        await roleOf(tx, spaceId, user.id)
        const access = await accessFor(tx, spaceId, 'user:' + user.id)
        const visible = visibleInvocations(spaceId, access.unobserved)
        const members = await tx.spaceMember.count({ where: { spaceId } })
        const where = { spaceId, ...eligible, id: { notIn: access.hidden } }
        const published = await tx.agent.count({ where })
        const services = await tx.agent.findMany({
          where,
          select: { id: true, name: true, description: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 3,
        })
        const counts = await tx.invocation.groupBy({
          by: ['status'],
          where: { ...visible.where, startedAt: { gte: start.data } },
          _count: true,
        })
        let calls = 0
        let errors = 0
        for (const { status, _count } of counts) {
          calls += _count
          if (status !== 'OK' && status !== 'RUNNING') errors += _count
        }
        const recent = await tx.invocation.findMany({
          ...visible,
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
          take: 5,
        })
        return {
          members,
          published,
          calls,
          errors,
          services: services.map((service) => ({
            ...service,
            ...capabilities(access.rule(service.id)),
          })),
          recent: (await withChanges(tx, spaceId, user.id, access.hidden, recent)).map(
            projectInvocation,
          ),
        }
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Get(':spaceId/members')
  roster(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string): Promise<Roster> {
    return this.db.$transaction(
      async (tx) => {
        const role = await roleOf(tx, spaceId, user.id)
        const members = await tx.spaceMember.findMany({
          where: { spaceId },
          select: { role: true, user: { select: profile } },
          orderBy: { joinedAt: 'asc' },
        })
        const invitations =
          role === 'MEMBER'
            ? []
            : await tx.invitation.findMany({
                where: { spaceId },
                select: { id: true, user: { select: profile } },
                orderBy: { createdAt: 'desc' },
              })
        const requests =
          role === 'MEMBER'
            ? []
            : await tx.spaceJoinRequest.findMany({
                where: { spaceId, rejected: false },
                select: { id: true, user: { select: profile }, note: true, createdAt: true },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              })
        const joinRequests = requests.map(({ createdAt, ...item }) => ({
          ...item,
          createdAt: createdAt.toISOString(),
        }))
        return { role, members, invitations, joinRequests }
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  private manage<T>(
    spaceId: string,
    userId: string,
    action: (tx: Tx, role: SpaceRole) => Promise<T>,
  ) {
    return writeSpace(this.db, spaceId, async (tx) => {
      const manager = await tx.spaceMember.findUnique({
        where: {
          ...membership(spaceId, userId),
          user: { disabled: false, mustChangePassword: false },
          role: { in: ['OWNER', 'ADMIN'] },
        },
        select: { role: true },
      })
      if (!manager) throw new ForbiddenException()
      return action(tx, manager.role)
    })
  }

  @Patch(':spaceId')
  rename(@Viewer() user: PlatformUser, @Param('spaceId') id: string, @Body() body: unknown) {
    return this.manage(id, user.id, (tx) => {
      const name = readName(body)
      checkSpaceText(name)
      return tx.space.update({
        where: { id },
        data: { name, listingRevision: { increment: 1 } },
        select: { id: true, name: true },
      })
    })
  }

  @Patch(':spaceId/listing')
  listing(@Viewer() user: PlatformUser, @Param('spaceId') id: string, @Body() body: unknown) {
    return this.manage(id, user.id, (tx) => updateListing(tx, id, body))
  }

  @Patch(':spaceId/retention')
  retention(@Viewer() user: PlatformUser, @Param('spaceId') id: string, @Body() body: unknown) {
    const input = retentionPolicy.safeParse(body)
    if (!input.success) throw new BadRequestException('请选择有效的正文留存期限')
    return this.manage(id, user.id, (tx) =>
      changeRetention(tx, id, input.data.retentionSeconds, input.data.revision),
    )
  }

  @Get(':spaceId/deletion-preview')
  async preview(
    @Viewer() user: PlatformUser,
    @Param('spaceId') id: string,
  ): Promise<SpaceDeletionPreview> {
    return this.db.$transaction(
      async (tx) => {
        if ((await roleOf(tx, id, user.id)) !== 'OWNER') throw new ForbiddenException()
        const { hidden, unobserved } = await accessFor(tx, id, 'user:' + user.id)
        const space = await tx.space.findUniqueOrThrow({
          where: { id },
          select: {
            name: true,
            _count: {
              select: {
                members: true,
                agents: { where: { id: { notIn: hidden } } },
                invocations: { where: { targetId: { notIn: unobserved } } },
              },
            },
          },
        })
        return { id, name: space.name, ...space._count }
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Delete(':spaceId')
  deleteSpace(@Viewer() user: PlatformUser, @Param('spaceId') id: string, @Body() body: unknown) {
    return this.manage(id, user.id, async (tx, role) => {
      if (role !== 'OWNER') throw new ForbiddenException()
      const name = readName(body)
      const space = await tx.space.findUniqueOrThrow({ where: { id }, select: { name: true } })
      if (space.name !== name) throw new ConflictException('名称不一致，请重新确认当前空间名称')

      // 新调用登记需通过空间外键检查，与 writeSpace 的 FOR UPDATE 互斥。
      // 以数据库时间判断，给网关超时后的收尾写入留出余量，避免异常退出永久阻塞删除。
      const running = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Invocation"
        WHERE "spaceId" = ${id} AND status = 'RUNNING'
          AND "deadlineAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
            - ${finalizationGraceMs} * INTERVAL '1 millisecond'
        LIMIT 1`
      if (running.length) throw new ConflictException('有网关请求正在进行，请等待请求结束后再删除')
      await tx.space.delete({ where: { id } })
    })
  }

  @Post(':spaceId/join-requests')
  apply(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Body() body: unknown) {
    return writeSpace(this.db, spaceId, (tx) => requestJoin(tx, spaceId, user.id, body))
  }

  @Delete(':spaceId/join-requests/:id')
  withdraw(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return writeSpace(this.db, spaceId, async (tx) => {
      const result = await tx.spaceJoinRequest.deleteMany({
        where: { id, spaceId, userId: user.id, rejected: false },
      })
      if (!result.count) throw new NotFoundException('加入申请不存在或已处理')
    })
  }

  @Post(':spaceId/join-requests/:id/approve')
  approve(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return this.manage(spaceId, user.id, (tx) => reviewRequest(tx, spaceId, id, true))
  }

  @Post(':spaceId/join-requests/:id/reject')
  reject(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Param('id') id: string) {
    return this.manage(spaceId, user.id, (tx) => reviewRequest(tx, spaceId, id, false))
  }

  @Post(':spaceId/invitations')
  invite(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Body() body: unknown) {
    return this.manage(spaceId, user.id, async (tx) => {
      const input = inviteMember.safeParse(body)
      if (!input.success) throw new BadRequestException('请输入有效的邮箱')
      const target = await tx.user.findUnique({
        where: { email: input.data.email, disabled: false },
        select: { id: true },
      })
      if (!target) throw new NotFoundException('未找到可邀请的账号，请确认对方已注册')
      await requireActiveUser(tx, target.id)
      const where = membership(spaceId, target.id)
      if (await tx.spaceMember.findUnique({ where, select: { userId: true } }))
        throw new ConflictException('该用户已在空间内')
      if (await tx.invitation.findUnique({ where })) throw new ConflictException('已邀请该用户')
      const request = await tx.spaceJoinRequest.findUnique({ where, select: { rejected: true } })
      if (request && !request.rejected)
        throw new ConflictException('该用户已提交申请，请在加入申请中处理')
      if (request) await tx.spaceJoinRequest.delete({ where })
      return tx.invitation.create({ data: { spaceId, userId: target.id }, select: { id: true } })
    })
  }

  @Post(':spaceId/invitations/:id/accept')
  accept(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Param('id') id: string) {
    return writeSpace(this.db, spaceId, async (tx) => {
      await requireActiveUser(tx, user.id)
      const removed = await tx.invitation.deleteMany({ where: { id, spaceId, userId: user.id } })
      if (!removed.count) throw new NotFoundException('邀请不存在或已失效')
      return tx.spaceMember.create({
        data: { spaceId, userId: user.id },
        select: { spaceId: true, userId: true, role: true, joinedAt: true },
      })
    })
  }

  @Delete(':spaceId/invitations/:id')
  cancel(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Param('id') id: string) {
    return writeSpace(this.db, spaceId, async (tx) => {
      const invite = await tx.invitation.findUnique({ where: { id, spaceId } })
      if (!invite) throw new NotFoundException('邀请不存在或已失效')
      if (invite.userId !== user.id && (await roleOf(tx, spaceId, user.id)) === 'MEMBER')
        throw new ForbiddenException()
      await tx.invitation.delete({ where: { id } })
    })
  }

  @Post(':spaceId/members/:id/ownership')
  transfer(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return this.manage(spaceId, user.id, async (tx, role) => {
      if (role !== 'OWNER' || user.id === id) throw new ForbiddenException()
      const result = await tx.spaceMember.updateMany({
        where: { spaceId, userId: id, user: { disabled: false } },
        data: { role: 'OWNER' },
      })
      if (!result.count) throw new ConflictException('请选择正常的空间成员')
      await tx.spaceMember.update({
        where: membership(spaceId, user.id),
        data: { role: 'ADMIN' },
        select: { role: true },
      })
      await audit(tx, user.id, id, '转让空间所有权', spaceId)
    })
  }

  @Patch(':spaceId/members/:id')
  change(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') userId: string,
    @Body() body: unknown,
  ) {
    return this.manage(spaceId, user.id, async (tx, role) => {
      if (role !== 'OWNER' || user.id === userId) throw new ForbiddenException()
      const input = changeRole.safeParse(body)
      if (!input.success) throw new BadRequestException('角色无效')
      const result = await tx.spaceMember.updateMany({
        where: { spaceId, userId, role: { not: 'OWNER' } },
        data: input.data,
      })
      if (!result.count) throw new NotFoundException('找不到可修改的成员')
    })
  }

  @Delete(':spaceId/members/:id')
  remove(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') userId: string,
  ) {
    return writeSpace(this.db, spaceId, async (tx) => {
      const role = await roleOf(tx, spaceId, user.id)
      const target = await roleOf(tx, spaceId, userId)
      if (
        target === 'OWNER' ||
        (user.id !== userId && role !== 'OWNER' && !(role === 'ADMIN' && target === 'MEMBER'))
      )
        throw new ForbiddenException()
      await tx.agent.updateMany({
        where: { spaceId, managerId: userId },
        data: { managerId: null, keyCipher: null },
      })
      await removeSubject(tx, 'user:' + userId, spaceId)
      await tx.spaceMember.delete({ where: membership(spaceId, userId) })
    })
  }
}
