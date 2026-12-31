import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { proxyCard, service, type Card } from '@shunhua/a2a'
import type { AgentDetail, AgentSummary } from '@shunhua/contracts'
import { Prisma } from './generated/prisma/client.js'
import { message } from './language.js'
import { origins } from './auth.js'
import { accessFor, canReadBody, capabilities } from './access.js'
import { formSettings } from './input-forms.js'
import { eligible, serviceHealth, lastCalls, type Sample } from './service-health.js'

const serviceFields = {
  restrictedSkills: true,
  id: true,
  manager: { select: { name: true } },
  card: true,
  connectorHash: true,
  syncedAt: true,
  disabled: true,
} as const
export const fields = {
  ...serviceFields,
  name: true,
  description: true,
  client: true,
} as const
type Entry = Prisma.AgentGetPayload<{ select: typeof fields }>

const endpoint = (spaceId: string, id: string) =>
  origins[0] + '/spaces/' + spaceId + '/agents/' + id + '/'
const cardUrl = (spaceId: string, id: string) =>
  endpoint(spaceId, id) + '.well-known/agent-card.json'

export function summary(spaceId: string, row: Entry, last?: Sample): AgentSummary {
  const card = row.card as Card | null
  const skills = card ? published(card, row.restrictedSkills).skills : []
  return {
    id: row.id,
    manager: row.manager?.name ?? message('待接管'),
    ...(!row.manager && { unassigned: true }),
    name: row.name,
    client: row.client,
    gatewayCardUrl: row.syncedAt && !row.disabled ? cardUrl(spaceId, row.id) : undefined,
    description: row.description,
    version: card?.version ?? '',
    iconUrl: card?.iconUrl,
    provider: card?.provider?.organization,
    defaultInputModes: card?.defaultInputModes ?? [],
    defaultOutputModes: card?.defaultOutputModes ?? [],
    health: card && row.syncedAt ? serviceHealth(row, last) : null,
    skills: skills.map((s) => s.name),
    tags: [...new Set(skills.flatMap((s) => s.tags))],
  }
}

function published(card: Card, restricted: string[]): Card {
  if (!restricted.length) return card
  const hidden = new Set(restricted)
  return { ...card, skills: card.skills.filter((s) => !hidden.has(s.id)) }
}

export async function catalog(
  tx: Prisma.TransactionClient,
  spaceId: string,
  { membership, caller }: { membership: Prisma.SpaceWhereInput; caller: string },
) {
  if (
    !(await tx.space.findFirst({
      // 请求路径和凭证可以各自限定空间，必须同时满足。
      where: { id: spaceId, AND: membership },
      select: { id: true },
    }))
  )
    throw new ForbiddenException()
  const filter = { ...eligible, spaceId }
  async function ruleFor(id: string) {
    const access = await accessFor(tx, spaceId, caller, id)
    return access.rule(id)
  }
  async function targetWhere(id: string, operation: 'discover' | 'invoke' | 'history') {
    const rule = await ruleFor(id)
    if (operation !== 'invoke' && !rule.discover) throw new NotFoundException()
    if (operation !== 'discover' && !rule.invoke) throw new ForbiddenException('未获准调用此服务')
    if (operation === 'history' && !canReadBody(rule))
      throw new ForbiddenException('未获准阅读正文')
    return { ...filter, id }
  }

  return {
    // 历史轮询只校验目标是否可用，随会话查询过滤，避免读取整张卡和上游凭证。
    async historyTarget(id: string) {
      const where = await targetWhere(id, 'history')
      return { ...where, card: { not: Prisma.AnyNull } }
    },
    async target(id: string, operation: 'discover' | 'invoke') {
      const row = await tx.agent.findUnique({
        where: await targetWhere(id, operation),
        select: {
          card: true,
          restrictedSkills: true,
          syncedAt: true,
          snapshotId: true,
          lastChangeId: true,
          connectorHash: true,
          upstreamCipher: true,
          cardAuthenticated: true,
          cardUrl: true,
          extendedUrl: true,
        },
      })
      if (!row?.card || !row.syncedAt) throw new NotFoundException('该空间内的服务不可用')
      return {
        card: published(row.card as Card, row.restrictedSkills),
        access: { ...row, syncedAt: row.syncedAt },
        endpoint: endpoint(spaceId, id),
      }
    },
    async list(query: unknown = '') {
      if (typeof query !== 'string' || query.length > 128 || query.includes('\0'))
        throw new BadRequestException('搜索词无效')
      const contains = query.trim().replace(/[\\%_]/g, '\\$&')
      const access = await accessFor(tx, spaceId, caller)
      const rows = await tx.agent.findMany({
        where: {
          ...filter,
          id: { notIn: access.hidden },
          search: { contains, mode: 'insensitive' },
        },
        select: fields,
        orderBy: { createdAt: 'desc' },
      })
      const agentCaller = caller.startsWith('agent:')
      const calls = await lastCalls(
        tx,
        agentCaller ? [] : rows.filter((row) => access.rule(row.id).observe).map((row) => row.id),
        spaceId,
      )
      return rows.map((row) => ({
        ...summary(spaceId, row, calls.get(row.id)),
        ...capabilities(access.rule(row.id)),
        ...(agentCaller && { canReadBody: false }),
      }))
    },
    async get(id: string): Promise<AgentDetail> {
      const rule = await ruleFor(id)
      if (!rule.discover) throw new NotFoundException()
      const row = await tx.agent.findUnique({
        where: { ...filter, id },
        select: { ...serviceFields, inputForms: true, managerId: true },
      })
      if (!row) throw new NotFoundException('该空间内的服务不可用')
      if (!row.card || !row.syncedAt) throw new NotFoundException('尚未绑定卡片')
      const last = rule.observe ? (await lastCalls(tx, [id], spaceId)).get(id) : undefined
      const card = published(row.card as Card, row.restrictedSkills)
      return {
        id,
        canViewChanges: rule.observe || caller === 'user:' + row.managerId,
        ...capabilities(rule),
        manager: row.manager?.name ?? message('待接管'),
        ...(!row.manager && { unassigned: true }),
        upstreamVersion: service(card).protocolVersion,
        forms: formSettings({ ...row, card: card as Prisma.JsonObject }).forms,
        health: serviceHealth(row, last),
        syncedAt: row.syncedAt.toISOString(),
        gatewayCardUrl: cardUrl(spaceId, id),
        card: proxyCard(card, endpoint(spaceId, id)),
      }
    },
  }
}
