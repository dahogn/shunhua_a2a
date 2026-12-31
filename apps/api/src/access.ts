import type { AccessRule } from '@shunhua/contracts'
import type { Prisma } from './generated/prisma/client.js'

// 已发布的服务默认由空间共享。保存策略时总是显式指定默认规则。
export const shared: AccessRule = {
  caller: '*',
  discover: true,
  invoke: true,
  observe: true,
  readBody: true,
}

export async function accessFor(
  tx: Prisma.TransactionClient,
  spaceId: string | { in: string[] },
  caller: string,
  targetId?: string,
) {
  const rules = await tx.serviceRule.findMany({
    where: { spaceId, targetId, caller: caller === '*' ? '*' : { in: ['*', caller] } },
    omit: { spaceId: true },
  })
  const effective = new Map<string, AccessRule>()
  for (const rule of rules) {
    if (rule.caller === caller || !effective.has(rule.targetId)) effective.set(rule.targetId, rule)
  }
  // 单个目标直接查表。分页和聚合在查询前按需生成排除列表。
  function excluded(allowed: (rule: AccessRule) => boolean) {
    const ids: string[] = []
    for (const [id, rule] of effective) if (!allowed(rule)) ids.push(id)
    return ids
  }
  return {
    rule: (id: string) => effective.get(id) ?? shared,
    get hidden() {
      return excluded((rule) => rule.discover)
    },
    get unobserved() {
      return excluded((rule) => rule.observe)
    },
    get redacted() {
      return excluded(canReadBody)
    },
    get blockedConversations() {
      return excluded((rule) => rule.discover && rule.invoke && canReadBody(rule))
    },
  }
}

export function canReadBody(rule: AccessRule) {
  return rule.observe && rule.readBody
}

export function capabilities(rule: AccessRule) {
  return { canInvoke: rule.invoke, canReadBody: canReadBody(rule) }
}

// 调用方离开后清理其个别授权。服务被删除时仍按原目标策略保护历史通信。
export async function removeSubject(
  tx: Prisma.TransactionClient,
  caller: string,
  spaceId?: string,
) {
  const where = { caller, spaceId }
  await tx.space.updateMany({
    where: { id: spaceId, rules: { some: where } },
    data: { accessRevision: { increment: 1 } },
  })
  await tx.serviceRule.deleteMany({ where })
}
