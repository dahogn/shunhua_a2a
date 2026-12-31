import { changeAgent } from './agent-access.js'
import { digest, issue, openKey, revokedKey as revoke } from './key-storage.js'
import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import { keyLifetime, type KeyInfo, type PlatformUser } from '@shunhua/contracts'
import { Auth, Viewer } from './auth.js'
import { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'

export const keyFields = {
  keyPrefix: true,
  keyCreatedAt: true,
  keyUsedAt: true,
  keyExpiresAt: true,
  keyRevokedAt: true,
} as const
const personalId = (spaceId: string, userId: string) => JSON.stringify([spaceId, userId])

type KeyRecord = Prisma.SpaceMemberGetPayload<{ select: typeof keyFields }>

export function keyInfo(row?: KeyRecord, paused = false): KeyInfo {
  const status = (): KeyInfo['keyStatus'] => {
    if (!row) return null
    if (row.keyRevokedAt) return 'revoked'
    if (!row.keyPrefix) return 'missing'
    if (row.keyExpiresAt && row.keyExpiresAt.getTime() <= Date.now()) return 'expired'
    return paused ? 'paused' : 'active'
  }
  return {
    keyStatus: status(),
    keyPrefix: row?.keyPrefix ?? null,
    keyCreatedAt: row?.keyCreatedAt?.toISOString() ?? null,
    keyUsedAt: row?.keyUsedAt?.toISOString() ?? null,
    keyExpiresAt: row?.keyExpiresAt?.toISOString() ?? null,
    keyRevokedAt: row?.keyRevokedAt?.toISOString() ?? null,
  }
}

function duration(body: unknown) {
  const input = keyLifetime.safeParse(body === undefined ? {} : body)
  if (!input.success) throw new BadRequestException('密钥期限应为 1 秒至 365 天或长期有效')
  return input.data.ttlSeconds
}

const validKey = () => ({
  keyRevokedAt: null,
  OR: [{ keyExpiresAt: null }, { keyExpiresAt: { gt: new Date() } }],
})

function reveal(kind: 'user' | 'agent', id: string, row: { keyCipher: string | null } | null) {
  if (!row?.keyCipher) throw new NotFoundException('密钥不可查看，请刷新或重置')
  try {
    return { key: openKey(kind, id, row.keyCipher) }
  } catch {
    throw new ConflictException('密钥无法解密，请联系管理员检查主密钥')
  }
}

@Controller()
@UseGuards(Auth)
export class CredentialsController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get('spaces/:spaceId/me/key')
  async current(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string) {
    const member = await this.db.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId, userId: user.id } },
      select: keyFields,
    })
    if (!member) throw new ForbiddenException('你不是该空间的成员')
    return keyInfo(member)
  }
  @Post('spaces/:spaceId/me/key/reveal')
  async viewPersonal(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string) {
    const member = await this.db.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId, userId: user.id } },
      select: { keyCipher: true, keyExpiresAt: true },
    })
    if (!member) throw new ForbiddenException('你不是该空间的成员')
    if (member.keyExpiresAt && member.keyExpiresAt.getTime() <= Date.now())
      throw new NotFoundException('密钥已到期，请重置')
    return reveal('user', personalId(spaceId, user.id), member)
  }
  private async changePersonal(
    userId: string,
    spaceId: string,
    data: ReturnType<typeof revoke | typeof issue>,
  ) {
    const { count } = await this.db.spaceMember.updateMany({ where: { spaceId, userId }, data })
    if (!count) throw new ForbiddenException('你不是该空间的成员')
  }
  @Post('spaces/:spaceId/me/key')
  personal(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string, @Body() body: unknown) {
    return this.changePersonal(
      user.id,
      spaceId,
      issue('user', personalId(spaceId, user.id), duration(body)),
    )
  }
  @Delete('spaces/:spaceId/me/key')
  remove(@Viewer() user: PlatformUser, @Param('spaceId') spaceId: string) {
    return this.changePersonal(user.id, spaceId, revoke())
  }
  @Post('spaces/:spaceId/registry/:id/client')
  addClient(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return changeAgent(this.db, spaceId, id, user.id, async (tx, agent) => {
      if (agent.client) throw new ConflictException('已添加 Client')
      await tx.agent.update({
        where: { id },
        data: { client: true },
        select: { id: true },
      })
    })
  }

  @Delete('spaces/:spaceId/registry/:id/client')
  disableClient(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return changeAgent(this.db, spaceId, id, user.id, async (tx) => {
      await tx.agent.update({ where: { id }, data: { client: false }, select: { id: true } })
    })
  }

  private clientKey<T>(
    userId: string,
    spaceId: string,
    id: string,
    action: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return changeAgent(this.db, spaceId, id, userId, (tx, agent) => {
      if (!agent.client) throw new ConflictException('请先添加 Client')
      if (agent.disabled) throw new ConflictException('智能体已停用')
      return action(tx)
    })
  }

  @Post('spaces/:spaceId/registry/:id/key/reveal')
  viewAgent(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return this.clientKey(user.id, spaceId, id, async (tx) =>
      reveal(
        'agent',
        id,
        await tx.agent.findUnique({ where: { id, ...validKey() }, select: { keyCipher: true } }),
      ),
    )
  }

  @Post('spaces/:spaceId/registry/:id/key')
  agent(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.clientKey(user.id, spaceId, id, async (tx) => {
      await tx.agent.update({
        where: { id },
        data: issue('agent', id, duration(body)),
        select: { id: true },
      })
    })
  }

  @Delete('spaces/:spaceId/registry/:id/key')
  removeAgent(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
  ) {
    return changeAgent(this.db, spaceId, id, user.id, async (tx) => {
      await tx.agent.update({ where: { id }, data: revoke(), select: { id: true } })
    })
  }
}

export function personalCaller(user: Pick<PlatformUser, 'id' | 'name'>, spaceId: string) {
  return {
    caller: 'user:' + user.id,
    callerName: user.name,
    membership: { id: spaceId, members: { some: { userId: user.id } } },
  }
}

export async function authenticated<T>(
  db: Database,
  header: string | undefined,
  run: (
    tx: Prisma.TransactionClient,
    caller: Awaited<ReturnType<typeof authenticate>>,
  ) => Promise<T>,
) {
  const key = /^Bearer +(shu_(user|agent)_[\w-]{43})$/i.exec(header ?? '')
  if (!key) throw new UnauthorizedException()
  const keyHash = digest(key[1])
  const personal = key[2] === 'user'
  const result = await db.$transaction(
    async (tx) => run(tx, await authenticate(tx, keyHash, personal)),
    { isolationLevel: 'RepeatableRead' },
  )
  // 完成快照读取后再更新时间，避免同一凭证的并发请求相互冲突。
  const keyUsedAt = new Date()
  const where = { keyHash, OR: [{ keyUsedAt: null }, { keyUsedAt: { lt: keyUsedAt } }] }
  if (personal) await db.spaceMember.updateMany({ where, data: { keyUsedAt } })
  else await db.agent.updateMany({ where, data: { keyUsedAt, activeAt: keyUsedAt } })
  return result
}

export async function authenticate(
  tx: Prisma.TransactionClient,
  keyHash: string,
  personal: boolean,
) {
  const select = { id: true, name: true }
  if (personal) {
    const member = await tx.spaceMember.findUnique({
      where: { keyHash, user: { disabled: false }, ...validKey() },
      select: { spaceId: true, user: { select } },
    })
    if (member) return personalCaller(member.user, member.spaceId)
  } else {
    const agent = await tx.agent.findUnique({
      where: { keyHash, disabled: false, client: true, ...validKey() },
      select: { ...select, spaceId: true },
    })
    if (agent)
      return {
        caller: 'agent:' + agent.id,
        callerName: agent.name,
        membership: { id: agent.spaceId },
      }
  }
  throw new UnauthorizedException()
}
