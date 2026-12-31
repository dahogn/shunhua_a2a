import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { z } from 'zod'
import type { PlatformUser } from '@shunhua/contracts'
import { Auth, Viewer } from './auth.js'
import { catalog } from './catalog.js'
import { personalCaller } from './credentials.js'
import { accessFor } from './access.js'
import { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'
import { forward } from './gateway.js'
import { admission, admitted } from './gateway-route.js'
import { conversationHistory } from './conversation-history.js'
import { roleOf } from './spaces.controller.js'
import { eligible } from './service-health.js'
import { bodyState } from './retention.js'

const playground = 'agents/:targetId/playground'
const clean = z
  .string()
  .trim()
  .max(100)
  .refine((v) => !v.includes('\0') && v.isWellFormed())
const search = z.strictObject({
  q: clean.optional(),
  before: z.string().max(128).optional(),
  archived: z.enum(['true', 'false']).optional(),
})
const edit = z.union([
  z.strictObject({ title: clean.refine(Boolean) }),
  z.strictObject({ archived: z.boolean() }),
])
const readableTitle = () => ({
  OR: [{ titleExpiresAt: null }, { titleExpiresAt: { gt: new Date() } }],
})

async function manageable(
  tx: Prisma.TransactionClient,
  spaceId: string,
  userId: string,
  id: string,
) {
  // 删除会话会回写调用外键。与策略收紧、授权变更互斥，再检查当前可见范围。
  await tx.$queryRaw`SELECT id FROM "Space" WHERE id=${spaceId} FOR SHARE`
  const { blockedConversations } = await accessFor(tx, spaceId, 'user:' + userId)
  return {
    id,
    spaceId,
    userId,
    target: eligible,
    targetId: { notIn: blockedConversations },
  }
}

@Controller('spaces/:spaceId')
@UseGuards(Auth)
export class PlaygroundController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get(['conversations', playground + '/conversations'])
  list(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('targetId') targetId: string | undefined,
    @Query() query: unknown,
  ) {
    const parsed = search.safeParse(query)
    if (!parsed.success) throw new BadRequestException('搜索条件无效')
    const { before, q, archived } = parsed.data
    const like = { contains: q?.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
    return this.db.$transaction(
      async (tx) => {
        await roleOf(tx, spaceId, user.id)
        const { blockedConversations } = await accessFor(tx, spaceId, 'user:' + user.id, targetId)
        const where = {
          spaceId,
          userId: user.id,
          targetId: { equals: targetId, notIn: blockedConversations },
          target: eligible,
          archived: archived === 'true',
          ...(q && { OR: [{ title: like, ...readableTitle() }, { target: { name: like } }] }),
        }
        if (
          before &&
          (typeof before !== 'string' ||
            !(await tx.playgroundConversation.findFirst({
              where: { ...where, id: before },
              select: { id: true },
            })))
        )
          throw new NotFoundException()
        const rows = await tx.playgroundConversation.findMany({
          where,
          take: 31,
          ...(before && { cursor: { id: before }, skip: 1 }),
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            title: true,
            titleExpiresAt: true,
            taskState: true,
            execution: true,
            createdAt: true,
            updatedAt: true,
            targetId: true,
            target: { select: { name: true } },
          },
        })
        const items = rows.slice(0, 30).map((row) => {
          const titleState = bodyState({
            bodyRemoved: !row.title,
            bodyExpiresAt: row.titleExpiresAt,
          })
          const title =
            titleState === 'available'
              ? row.title
              : titleState === 'expired'
                ? '正文已到期'
                : '仅保留元数据'
          return { ...row, title, titleState }
        })
        return { items, next: rows.length > 30 ? rows[29].id : null }
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Patch('conversations/:id')
  async update(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const input = edit.safeParse(body)
    if (!input.success)
      throw new BadRequestException('请输入 1 至 100 个字符的会话标题或设置归档状态')
    const result = await this.db.$transaction(async (tx) => {
      const where = await manageable(tx, spaceId, user.id, id)
      const rename = 'title' in input.data
      const result = await tx.playgroundConversation.updateMany({
        where: { ...where, ...(rename && { title: { not: '' }, ...readableTitle() }) },
        data: input.data,
      })
      if (rename && !result.count && (await tx.playgroundConversation.count({ where })))
        throw new ConflictException('正文留存策略禁止保存该会话的标题')
      return result
    })
    if (!result.count) throw new NotFoundException('找不到对话')
    return { id }
  }

  @Delete('conversations/:id')
  async remove(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return this.db.$transaction(async (tx) => {
      const where = await manageable(tx, spaceId, user.id, id)
      const result = await tx.playgroundConversation.deleteMany({
        where: { ...where, execution: { not: 'running' } },
      })
      if (result.count) return { id }
      if (await tx.playgroundConversation.count({ where }))
        throw new ConflictException('会话仍在执行，请稍后再删除')
      throw new NotFoundException('找不到对话')
    })
  }

  @Get(playground + '/conversations/:id')
  detail(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('targetId') targetId: string,
    @Param('id') id: string,
    @Headers('if-none-match') known: string | undefined,
    @Res({ passthrough: true }) res: Response,
    @Query('before') before?: string,
    @Query('after') after?: string,
  ) {
    return this.db.$transaction(
      async (tx) => {
        const services = await catalog(tx, spaceId, personalCaller(user, spaceId))
        const target = await services.historyTarget(targetId)
        const row = await tx.playgroundConversation.findFirst({
          where: { id, spaceId, targetId, userId: user.id, target },
          select: {
            id: true,
            contextId: true,
            activeTaskId: true,
            taskState: true,
            execution: true,
          },
        })
        if (!row) throw new NotFoundException('找不到对话')
        const { tag, data } = await conversationHistory(tx, row, { before, known, after })
        if (tag) res.set('ETag', tag)
        if (!data) res.status(304)
        return data
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Post(playground)
  async call(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('targetId') targetId: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const target = await this.db.$transaction(
      (tx) =>
        admission(
          tx,
          spaceId,
          targetId,
          personalCaller(user, spaceId),
          'JSONRPC',
          req.body?.method,
          req.get('traceparent'),
        ),
      { isolationLevel: 'RepeatableRead' },
    )
    await forward(this.db, req, res.status(200), admitted(target), req.body, user.id)
  }
}
