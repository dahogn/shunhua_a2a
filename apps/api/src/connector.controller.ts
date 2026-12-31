import { randomUUID } from 'node:crypto'
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Inject,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common'
import type { PlatformUser } from '@shunhua/contracts'
import { Tunnels } from './tunnels.js'
import { Auth, Viewer, ViewerSession } from './auth.js'
import { binding, connectorSource, registration } from './connector.js'
import { keyFields, keyInfo } from './credentials.js'
import { Database } from './database.js'
import { Prisma } from './generated/prisma/client.js'
import { digest, issue } from './key-storage.js'
import { roleOf, writeSpace } from './spaces.controller.js'

const denied = () => new ForbiddenException('请核对空间成员、智能体负责人和启用状态')

@Controller('spaces/:spaceId/connectors')
@UseGuards(Auth)
export class ConnectorController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Tunnels) private readonly tunnels: Tunnels,
  ) {}

  @Post(':id/tickets')
  async ticket(
    @Viewer() user: PlatformUser,
    @ViewerSession() session: string,
    @Param('spaceId') spaceId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const input = registration.safeParse(body)
    if (!input.success) throw new BadRequestException('请检查连接请求')
    const { proof, cardUrl, rpcUrl, card } = input.data
    return this.tunnels.issue({
      id,
      spaceId,
      session,
      managerId: user.id,
      connectorHash: digest(proof),
      rpcUrl,
      source: connectorSource(cardUrl, rpcUrl, JSON.stringify(card)),
    })
  }

  @Post()
  async bind(
    @Viewer() user: PlatformUser,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ) {
    const input = binding.safeParse(body)
    if (!input.success) throw new BadRequestException('请检查绑定请求')
    const { proof, cardUrl, rpcUrl, card } = input.data
    const { client } = input.data
    const connectorHash = digest(proof)
    const data = connectorSource(cardUrl, rpcUrl, JSON.stringify(card))

    // 登录会话和本机绑定均需有效。目录只发布已从实际连接核对过的卡片。
    try {
      return await writeSpace(this.db, spaceId, async (tx) => {
        await roleOf(tx, spaceId, user.id)
        const agent = await tx.agent.findUnique({
          where: { connectorHash },
          select: {
            id: true,
            managerId: true,
            spaceId: true,
            name: true,
            cardUrl: true,
            disabled: true,
            client: true,
            ...keyFields,
            keyCipher: true,
          },
        })
        if (!agent) {
          const id = randomUUID()
          return tx.agent.create({
            data: {
              ...data,
              id,
              spaceId,
              managerId: user.id,
              connectorHash,
              ...(client && { client, ...issue('agent', id) }),
            },
            select: { id: true },
          })
        }
        if (
          agent.spaceId !== spaceId ||
          agent.managerId !== user.id ||
          agent.disabled ||
          agent.cardUrl !== cardUrl ||
          agent.name !== data.name
        )
          throw denied()
        if (client) {
          // 只为从未签发过密钥的 Client 创建首把密钥。暂停、撤销与到期由负责人处理。
          const { keyStatus } = keyInfo(agent)
          if (
            !agent.client ||
            (keyStatus !== 'missing' && (keyStatus !== 'active' || !agent.keyCipher))
          )
            throw new ConflictException('请核对 Client 状态与密钥')
          if (keyStatus === 'missing')
            await tx.agent.update({
              where: { id: agent.id },
              data: issue('agent', agent.id),
              select: { id: true },
            })
        }
        return { id: agent.id }
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw denied()
      throw error
    }
  }
}
