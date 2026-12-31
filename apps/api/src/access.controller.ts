import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common'
import { changeAccess, type AccessSettings, type PlatformUser } from '@shunhua/contracts'
import { shared } from './access.js'
import { audit } from './admin.js'
import { Auth, Viewer } from './auth.js'
import { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'
import { roleOf, writeSpace } from './spaces.controller.js'

async function settings(
  tx: Prisma.TransactionClient,
  spaceId: string,
  targetId: string,
  userId: string,
): Promise<AccessSettings> {
  if ((await roleOf(tx, spaceId, userId)) === 'MEMBER') throw new ForbiddenException()
  const target = await tx.agent.findUnique({
    where: { id: targetId, spaceId, cardUrl: { not: null } },
    select: { space: { select: { accessRevision: true } } },
  })
  if (!target) throw new NotFoundException('找不到目标服务')
  const rules = await tx.serviceRule.findMany({
    where: { spaceId, targetId },
    omit: { spaceId: true, targetId: true },
    orderBy: { caller: 'asc' },
  })
  const members = await tx.spaceMember.findMany({
    where: { spaceId },
    select: { user: { select: { id: true, name: true } } },
    orderBy: { joinedAt: 'asc' },
  })
  // 暂停 Client 时保留明确的限制，可随时查看和收紧。
  const clients = await tx.agent.findMany({
    where: {
      spaceId,
      OR: [
        { client: true },
        {
          id: {
            in: rules.flatMap((r) => (r.caller.startsWith('agent:') ? [r.caller.slice(6)] : [])),
          },
        },
      ],
    },
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' },
  })
  return {
    revision: target.space.accessRevision,
    rules: [
      rules.find((r) => r.caller === '*') ?? shared,
      ...rules.filter((r) => r.caller !== '*'),
    ],
    subjects: [
      ...members.map(({ user }) => ({ caller: 'user:' + user.id, name: user.name })),
      ...clients.map(({ id, name }) => ({ caller: 'agent:' + id, name })),
    ],
  }
}

@Controller('spaces/:spaceId/registry/:id/access')
@UseGuards(Auth)
export class AccessController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get()
  get(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Param('id') id: string) {
    return this.db.$transaction((tx) => settings(tx, spaceId, id, user.id), {
      isolationLevel: 'RepeatableRead',
    })
  }

  @Put()
  replace(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') targetId: string,
    @Body() body: unknown,
  ) {
    const input = changeAccess.safeParse(body)
    if (!input.success) throw new BadRequestException('请检查服务访问规则')
    const { revision, rules } = input.data
    return writeSpace(this.db, spaceId, async (tx) => {
      const current = await settings(tx, spaceId, targetId, user.id)
      if (current.revision !== revision) throw new ConflictException('访问规则已变更，请刷新后重试')
      const allowed = new Set(['*', ...current.subjects.map((item) => item.caller)])
      for (const rule of rules) {
        if (!allowed.delete(rule.caller)) throw new BadRequestException('身份重复或不属于该空间')
        if ((rule.readBody && !rule.observe) || (rule.caller.startsWith('agent:') && rule.observe))
          throw new BadRequestException('请检查通信关系和正文权限')
      }
      if (rules[0].caller !== '*') throw new BadRequestException('请先指定服务的默认规则')
      await tx.serviceRule.deleteMany({ where: { spaceId, targetId } })
      await tx.serviceRule.createMany({
        data: rules.map((rule) => ({ ...rule, spaceId, targetId })),
      })
      await tx.space.update({
        where: { id: spaceId },
        data: { accessRevision: { increment: 1 } },
        select: { id: true },
      })
      await audit(tx, user.id, null, '设置服务权限', spaceId + '/' + targetId)
      return { ...current, rules, revision: revision + 1 }
    })
  }
}
