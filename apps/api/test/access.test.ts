import { expect, test, vi } from 'vitest'
import { accessFor, capabilities, shared } from '../src/access.js'
import type { Prisma } from '../src/generated/prisma/client.js'

test('单独规则完整覆盖默认规则，列表和单个目标按相同权限判断', async () => {
  const caller = 'user:member'
  const deny = { discover: false, invoke: false, observe: false, readBody: false }
  const rules = [
    { ...deny, caller: '*', targetId: 'allowed' },
    { ...shared, caller, targetId: 'allowed' },
    { ...shared, targetId: 'hidden' },
    { ...deny, caller, targetId: 'hidden' },
    { ...shared, targetId: 'metadata', readBody: false },
    { ...shared, targetId: 'readonly', invoke: false },
  ]
  const findMany = vi.fn()
  const tx = { serviceRule: { findMany } } as unknown as Prisma.TransactionClient
  for (const rows of [rules, rules.toReversed()]) {
    findMany.mockResolvedValueOnce(rows)
    const access = await accessFor(tx, 'space', caller)
    expect(access.rule('unconfigured')).toEqual(shared)
    expect(capabilities(access.rule('allowed'))).toEqual({ canInvoke: true, canReadBody: true })
    expect(capabilities(access.rule('hidden'))).toEqual({ canInvoke: false, canReadBody: false })
    expect(access.hidden).toEqual(['hidden'])
    expect(access.unobserved).toEqual(['hidden'])
    expect(access.redacted.sort()).toEqual(['hidden', 'metadata'])
    expect(access.blockedConversations.sort()).toEqual(['hidden', 'metadata', 'readonly'])
  }
})
