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
  Put,
  Query,
  UseGuards,
} from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { allowsAnonymous, privateGatewayValue, previewCard, type Card } from '@shunhua/a2a'
import {
  changeStatus,
  clientRegistration,
  type AgentPreview,
  type ManagedAgent,
  type PlatformUser,
} from '@shunhua/contracts'
import { Auth, Viewer } from './auth.js'
import { Database } from './database.js'
import { Prisma } from './generated/prisma/client.js'

import { roleOf, writeSpace } from './spaces.controller.js'
import { accessFor, capabilities, removeSubject } from './access.js'
import { managedAgent, changeAgent } from './agent-access.js'
import { keyFields, keyInfo, personalCaller } from './credentials.js'
import { previewSource, rpcUrl, source, publication } from './server-card.js'
import { catalog, fields, summary } from './catalog.js'
import { formSettings, supplements, updateForms } from './input-forms.js'
import { connectedSince } from './tunnels.js'
import { ServiceChecks, lastCalls } from './service-health.js'
import { credentialInfo, satisfied, authScope } from './upstream-auth.js'
import { forgetTokens } from './upstream-token.js'
import { audit } from './admin.js'
import { changeHistory } from './agent-changes.js'
import { compareCards } from './card-difference.js'
import { recordCard, storedCard } from './record-card.js'

async function save<T>(operation: Promise<T>) {
  try {
    return await operation
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') throw new ConflictException('该空间已接入此卡片地址')
      if (err.code === 'P2025') throw new NotFoundException('智能体不存在或已变更，请刷新')
    }
    throw err
  }
}

@Controller('spaces/:spaceId')
@UseGuards(Auth)
export class AgentsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ServiceChecks) private readonly checks: ServiceChecks,
  ) {}

  @Post('agents/:id/check')
  async sharedCheck(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    await this.db.$transaction(
      async (tx) =>
        (await catalog(tx, spaceId, personalCaller(user, spaceId))).target(id, 'discover'),
      { isolationLevel: 'RepeatableRead' },
    )
    if (!(await this.checks.check(id, spaceId))) throw new NotFoundException('找不到可检测的服务')
  }

  @Get('registry')
  registry(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
  ): Promise<ManagedAgent[]> {
    return this.db.$transaction(
      async (tx) => {
        const role = await roleOf(tx, spaceId, user.id)
        const access = await accessFor(tx, spaceId, 'user:' + user.id)
        const rows = await tx.agent.findMany({
          where: { spaceId, ...(role === 'MEMBER' ? { managerId: user.id } : {}) },
          select: {
            ...fields,
            managerId: true,
            suspended: true,
            cardUrl: true,
            upstreamCipher: true,
            cardAuthenticated: true,
            extendedUrl: true,
            ...keyFields,
            activeAt: true,
            // 通过是否存在可解密副本决定接管后的查看入口。
            keyCipher: true,
          },
          orderBy: { createdAt: 'desc' },
        })
        const calls = await lastCalls(
          tx,
          rows.filter((row) => row.card && access.rule(row.id).observe).map((row) => row.id),
          spaceId,
        )
        return rows.map((row) => {
          const rule = access.rule(row.id)
          const key = keyInfo(
            row.managerId === user.id ? row : undefined,
            row.disabled || !row.client,
          )
          return {
            ...summary(spaceId, row, calls.get(row.id)),
            ...capabilities(rule),
            ...(!rule.discover && { gatewayCardUrl: undefined }),
            managed: row.managerId === user.id,
            ...(row.managerId === user.id && row.upstreamCipher && row.card
              ? credentialInfo(row.id, rpcUrl(row.card), row)
              : {}),
            lastSuccessAt: calls.get(row.id)?.lastSuccess?.toISOString(),
            canReveal: key.keyStatus === 'active' && !!row.keyCipher,
            cardUrl: row.cardUrl,
            connector: row.connectorHash
              ? connectedSince(row.id, row.syncedAt)
                ? 'online'
                : 'offline'
              : undefined,
            cardAuthenticated: row.cardAuthenticated,
            extendedUrl: row.extendedUrl,
            credentialUrl: row.upstreamCipher ? rpcUrl(row.card) : null,
            requiresAuth: !!row.cardUrl && (!row.card || !allowsAnonymous(row.card as Card)),
            disabled: row.disabled,
            suspended: row.suspended,
            ...key,
            activeAt: row.activeAt?.toISOString() ?? null,
            syncedAt: row.syncedAt?.toISOString() ?? null,
          }
        })
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Get('registry/:id/card')
  original(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return this.db.$transaction(
      async (tx) => {
        const { card, syncedAt } = await managedAgent(tx, spaceId, id, user.id)
        if (!card || !syncedAt) throw new NotFoundException('尚未同步卡片')
        return { card, endpoint: rpcUrl(card), syncedAt: syncedAt.toISOString() }
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Post(['registry/preview', 'registry/:id/preview'])
  async preview(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string | undefined,
    @Body() body: unknown,
  ): Promise<AgentPreview> {
    const authorize = async () => {
      if (id) return managedAgent(this.db, spaceId, id, user.id)
      await roleOf(this.db, spaceId, user.id)
    }
    const current = await authorize()
    const { preview, card, cardUrl, extendedRoute } = await previewSource(body, id, current)
    const latest = await authorize()
    if (latest?.upstreamCipher !== current?.upstreamCipher)
      throw new ConflictException('认证配置已变更，请重新预览')
    const previous = storedCard(latest)
    if (previous) {
      const change = compareCards(previous, {
        card,
        cardUrl,
        extendedRoute,
        restrictedSkills: preview.restrictedSkills,
      })
      if (change.differences.length) return { ...preview, change }
    }
    return preview
  }

  @Post('registry')
  async register(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ) {
    await roleOf(this.db, spaceId, user.id)
    const profile = clientRegistration.safeParse(body)
    if (!profile.success && body && typeof body === 'object' && 'name' in body)
      throw new BadRequestException('请检查智能体名称和描述')
    if (profile.success && privateGatewayValue.test(JSON.stringify(profile.data)))
      throw new BadRequestException('身份信息不能包含密钥')
    const id = randomUUID()
    const data = profile.success
      ? { ...profile.data, description: profile.data.description ?? '', client: true }
      : await source(body, id)
    return save(
      writeSpace(this.db, spaceId, async (tx) => {
        await roleOf(tx, spaceId, user.id)
        if ('upstreamCipher' in data && data.upstreamCipher)
          await audit(tx, user.id, null, '设置上游凭证', spaceId + '/' + id)
        const agent = await tx.agent.create({
          data: { ...data, id, spaceId, managerId: user.id },
          select: { id: true },
        })
        if (!profile.success) await recordCard(tx, id)
        return agent
      }),
    )
  }

  private async refresh(
    spaceId: string,
    userId: string,
    id: string,
    edit?: unknown,
    sync?: { revision: unknown; upstream: unknown },
  ) {
    // 网络读取在锁外进行，写回时重新检查负责人及卡片版本。
    const current = await managedAgent(this.db, spaceId, id, userId)
    if (current.connectorHash) throw new ConflictException('请使用 Connector 在本机确认卡片')
    const data = await source(edit ?? { cardUrl: current.cardUrl, ...sync }, id, current)
    const saved = await save(
      changeAgent(this.db, spaceId, id, userId, async (tx, row) => {
        if (
          (sync?.upstream || (edit && typeof edit === 'object' && 'upstream' in edit)) &&
          (row.upstreamCipher || data.upstreamCipher)
        ) {
          const action = !data.upstreamCipher
            ? '移除上游凭证'
            : row.upstreamCipher
              ? '更换上游凭证'
              : '设置上游凭证'
          await audit(tx, userId, null, action, spaceId + '/' + id)
        }
        const updated = await tx.agent.update({
          where: {
            id,
            cardUrl: current.cardUrl,
            syncedAt: current.syncedAt,
            upstreamCipher: current.upstreamCipher,
          },
          data: {
            ...data,
            inputForms:
              row.cardUrl === data.cardUrl
                ? (supplements(data.card as Card, row.inputForms) as Prisma.InputJsonArray)
                : [],
          },
          select: { id: true },
        })
        await recordCard(tx, id, row)
        return updated
      }),
    )
    if (current.upstreamCipher) forgetTokens(authScope(id, current.upstreamCipher))
    return saved
  }

  @Put('registry/:id/server')
  edit(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.refresh(spaceId, user.id, id, body ?? {})
  }

  @Get('registry/:id/forms')
  async forms(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return formSettings(await managedAgent(this.db, spaceId, id, user.id))
  }

  @Put('registry/:id/forms')
  async editForm(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await changeAgent(this.db, spaceId, id, user.id, async (tx, row) => {
      const inputForms = updateForms(row, body) as Prisma.InputJsonArray
      await tx.agent.update({ where: { id }, data: { inputForms }, select: { id: true } })
    })
  }

  @Post('registry/:id/sync')
  sync(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body('revision') revision: unknown,
    @Body('upstream') upstream: unknown,
  ) {
    return this.refresh(spaceId, user.id, id, undefined, { revision, upstream })
  }

  @Delete('registry/:id/server/auth')
  async removeCredentials(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    await changeAgent(this.db, spaceId, id, user.id, async (tx, row) => {
      if (!row.upstreamCipher) throw new NotFoundException('尚未配置上游凭证')
      forgetTokens(authScope(id, row.upstreamCipher))
      await audit(tx, user.id, null, '移除上游凭证', spaceId + '/' + id)
      const protectedCard = row.cardAuthenticated || !!row.extendedUrl
      const required = protectedCard || !allowsAnonymous(row.card as Card)
      const view = previewCard(row.card as Card)
      const restricted = view.card.skills.filter((s) => !satisfied(view, [], s)).map((s) => s.id)
      await tx.agent.update({
        where: { id },
        // 强制认证的 Server 撤下目录发布，保留配置供重新同步。Client 独立可用。
        data: {
          upstreamCipher: null,
          ...publication(view.card, restricted),
          cardAuthenticated: false,
          extendedUrl: null,
          syncedAt: required ? null : new Date(),
          ...(protectedCard && {
            card: Prisma.DbNull,
            inputForms: [],
            search: '',
            description: '',
          }),
        },
        select: { id: true },
      })
      if (!required) await recordCard(tx, id, row)
    })
    this.checks.clear(id)
  }

  @Patch('registry/:id')
  async status(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const input = changeStatus.safeParse(body)
    if (!input.success) throw new BadRequestException('状态无效')
    await writeSpace(this.db, spaceId, async (tx) => {
      const role = await roleOf(tx, spaceId, user.id)
      const row = await tx.agent.findUnique({
        where: { id, spaceId },
        select: { managerId: true, suspended: true },
      })
      if (!row) throw new NotFoundException('智能体不存在')
      if (role === 'MEMBER' && (row.managerId !== user.id || row.suspended))
        throw new ForbiddenException()
      const { disabled } = input.data
      await tx.agent.update({
        where: { id },
        data: { disabled, suspended: disabled && role !== 'MEMBER' },
        select: { id: true },
      })
    })
    this.checks.clear(id)
  }

  @Post('registry/:id/takeover')
  takeover(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return writeSpace(this.db, spaceId, async (tx) => {
      if ((await roleOf(tx, spaceId, user.id)) === 'MEMBER') throw new ForbiddenException()
      const row = await tx.agent.findUnique({ where: { id, spaceId }, select: { managerId: true } })
      if (!row) throw new NotFoundException('智能体不存在')
      if (row.managerId === user.id) throw new ConflictException('你已负责此智能体')
      // 保留已分发密钥的摘要用于认证，接管者只能查看自己轮换后的密钥。
      await tx.agent.update({
        where: { id },
        data: { managerId: user.id, keyCipher: null },
        select: { id: true },
      })
    })
  }

  @Delete('registry/:id')
  remove(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Param('id') id: string) {
    return changeAgent(this.db, spaceId, id, user.id, async (tx, row) => {
      if (row.upstreamCipher) forgetTokens(authScope(id, row.upstreamCipher))
      await removeSubject(tx, 'agent:' + id, spaceId)
      return tx.agent.delete({ where: { id }, select: { id: true } })
    })
  }

  @Get('agents/:id/changes')
  history(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Query('page') page: unknown = '1',
  ) {
    if (typeof page !== 'string' || !/^[1-9]\d{0,6}$/.test(page)) throw new BadRequestException()
    return this.db.$transaction(
      async (tx) => {
        await roleOf(tx, spaceId, user.id)
        return changeHistory(tx, spaceId, user.id, id, Number(page))
      },
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Get('agents')
  list(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Query('q') query: unknown,
  ) {
    return this.db.$transaction(
      async (tx) => (await catalog(tx, spaceId, personalCaller(user, spaceId))).list(query),
      { isolationLevel: 'RepeatableRead' },
    )
  }

  @Get('agents/:id')
  shared(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Param('id') id: string) {
    return this.db.$transaction(
      async (tx) => (await catalog(tx, spaceId, personalCaller(user, spaceId))).get(id),
      { isolationLevel: 'RepeatableRead' },
    )
  }
}
