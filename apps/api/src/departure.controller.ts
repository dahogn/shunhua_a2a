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
  Post,
  UseGuards,
} from '@nestjs/common'
import { transferRequired, type PlatformUser } from '@shunhua/contracts'
import { english } from './language.js'
import { z } from 'zod'
import { adminWrite, audit } from './admin.js'
import { Auth, profile, Viewer } from './auth.js'
import { Database } from './database.js'
import { removeSubject } from './access.js'
import type { Prisma } from './generated/prisma/client.js'

type Tx = Prisma.TransactionClient
const transfer = z.strictObject({
  successor: z.string().min(1),
  ownership: z.boolean(),
  agentIds: z.array(z.string().min(1)),
})
const confirm = z.strictObject({
  email: z.string().trim().toLowerCase().email(),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^(?!.*shu_(?:user|agent)_[\w-]{43})[^\0\r\n]+$/),
})

async function target(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`
  const user = await tx.user.findUnique({
    where: { id },
    select: { role: true, email: true, departedAt: true },
  })
  if (!user) throw new NotFoundException('账号不存在')
  if (user.role !== 'USER') throw new ForbiddenException('请先撤销平台管理员权限')
  return user
}

@Controller('admin/users/:id')
@UseGuards(Auth)
export class DepartureController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get('successors/:spaceId')
  async successors(
    @Viewer() actor: PlatformUser,
    @Param('id') id: string,
    @Param('spaceId') spaceId: string,
  ) {
    if (actor.role !== 'ADMIN' || actor.id === id) throw new ForbiddenException()
    const space = await this.db.space.findFirst({
      where: {
        id: spaceId,
        members: { some: { userId: id, user: { role: 'USER' } } },
        OR: [
          { members: { some: { userId: id, role: 'OWNER' } } },
          { agents: { some: { managerId: id } } },
        ],
      },
      select: {
        members: {
          where: { userId: { notIn: [id, actor.id] }, user: { disabled: false } },
          select: { role: true, user: { select: profile } },
          orderBy: { joinedAt: 'asc' },
        },
      },
    })
    if (!space) throw new NotFoundException('待交接的资源已变化，请刷新')
    return space.members
  }

  @Post('transfer/:spaceId')
  handover(
    @Viewer() actor: PlatformUser,
    @Param('id') id: string,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ) {
    const input = transfer.safeParse(body)
    if (!input.success) throw new BadRequestException('请选择接任成员')
    const { successor, ownership, agentIds } = input.data
    if ([actor.id, id].includes(successor) || (!ownership && !agentIds.length))
      throw new BadRequestException('请选择其他在职成员及要交接的资源')
    return adminWrite(this.db, actor.id, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Space" WHERE id = ${spaceId} FOR UPDATE`
      await target(tx, id)
      const member = await tx.spaceMember.findFirst({
        where: { spaceId, userId: successor, user: { disabled: false } },
        select: { role: true },
      })
      if (!member) throw new ConflictException('接任人必须是本空间的正常成员')
      const source = await tx.spaceMember.findUnique({
        where: { spaceId_userId: { spaceId, userId: id } },
        select: { role: true },
      })
      if (!source || (ownership && source.role !== 'OWNER'))
        throw new ConflictException('空间角色已变化，请刷新')
      if (ownership) {
        await tx.spaceMember.updateMany({ where: { spaceId, userId: id }, data: { role: 'ADMIN' } })
        await tx.spaceMember.updateMany({
          where: { spaceId, userId: successor },
          data: { role: 'OWNER' },
        })
      }
      // 沿用空间接管规则，保留独立 Client 调用能力，接任人只能查看轮换后的密钥。
      const moved = await tx.agent.updateMany({
        where: { spaceId, managerId: id, id: { in: agentIds } },
        data: { managerId: successor, keyCipher: null },
      })
      if (moved.count !== agentIds.length) throw new ConflictException('智能体负责人已变化，请刷新')
      await audit(
        tx,
        actor.id,
        id,
        '资源交接',
        JSON.stringify({ spaceId, successor, ownership, agentIds }),
      )
    })
  }

  @Post('depart')
  depart(@Viewer() actor: PlatformUser, @Param('id') id: string, @Body() body: unknown) {
    return this.remove(actor.id, id, body, false)
  }

  @Delete()
  deleteUser(@Viewer() actor: PlatformUser, @Param('id') id: string, @Body() body: unknown) {
    return this.remove(actor.id, id, body, true)
  }

  private remove(actorId: string, id: string, body: unknown, permanent: boolean) {
    const input = confirm.safeParse(body)
    if (!input.success) throw new BadRequestException('请核对邮箱并填写原因')
    const { email, reason } = input.data
    return adminWrite(this.db, actorId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Space" WHERE id IN
        (SELECT "spaceId" FROM "SpaceMember" WHERE "userId" = ${id}) ORDER BY id FOR UPDATE`
      const user = await target(tx, id)
      if (user.email !== email) throw new ConflictException('邮箱不匹配，请核对账号')
      if (!permanent && user.departedAt) throw new ConflictException('该用户已离开')
      const owners = await tx.spaceMember.count({ where: { userId: id, role: 'OWNER' } })
      const agents = await tx.agent.count({ where: { managerId: id } })
      if (owners || agents)
        throw new ConflictException({
          code: 'TRANSFER_REQUIRED',
          owners,
          agents,
          message: transferRequired(owners, agents, english()),
        })

      await tx.session.deleteMany({ where: { userId: id } })
      await tx.invitation.deleteMany({ where: { userId: id } })
      await tx.spaceJoinRequest.deleteMany({ where: { userId: id } })
      await tx.registrationInvite.deleteMany({ where: { email } })
      await removeSubject(tx, 'user:' + id)
      await tx.spaceMember.deleteMany({ where: { userId: id } })
      if (permanent) await tx.user.delete({ where: { id }, select: { id: true } })
      else
        await tx.user.update({
          where: { id },
          select: { id: true },
          data: {
            disabled: true,
            disabledUntil: null,
            departedAt: new Date(),
            disabledReason: reason,
          },
        })
      await audit(tx, actorId, id, permanent ? '删除账号' : '正式离开', email, reason)
    })
  }
}
