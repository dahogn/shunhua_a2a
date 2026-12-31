import { expect, it, vi } from 'vitest'
import { decodeReply, privateGatewayValue } from '@shunhua/a2a'
import type { Database } from './database.js'
import { delegation, invocationLink } from './delegation.js'
import { maskPayload } from './observation.js'

it('拒绝通过 RPC 消息正文回显委托标记', () => {
  const link = invocationLink('space', 'reader', 'original-invocation-identifier')
  const reply = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { message: { text: link } } })
  expect(privateGatewayValue.test(reply)).toBe(true)
  expect(() => decodeReply(reply, 1)).toThrow()
})

it('只以同空间接收方的有效关联标记识别父调用，忽略明文 ID 和外来标记', async () => {
  const query = vi.fn().mockResolvedValue([{ root: 'first', depth: 2, cycle: false }])
  const db = { $queryRaw: query } as unknown as Database
  const link = invocationLink('space', 'reader', 'original-invocation-identifier')
  const associate = (spaceId: string, caller: string, value = link) =>
    delegation(db, { spaceId, caller, targetId: 'review' }, value, 'SendMessage')
  await expect(associate('other', 'agent:reader')).resolves.toBeUndefined()
  await expect(associate('space', 'user:reader')).resolves.toBeUndefined()
  await expect(associate('space', 'agent:search')).resolves.toBeUndefined()
  await expect(
    associate('space', 'agent:reader', 'original-invocation-identifier'),
  ).resolves.toBeUndefined()
  await expect(
    associate('space', 'agent:reader', link.slice(0, -5) + 'XXXX='),
  ).resolves.toBeUndefined()
  expect(query).not.toHaveBeenCalled()
  expect(maskPayload({ text: link })).toEqual({ text: '[已隐藏]' })
  await expect(associate('space', 'agent:reader')).resolves.toEqual({
    link: { parentInvocationId: 'original-invocation-identifier', rootInvocationId: 'first' },
    depth: 3,
    cycle: false,
  })
  query.mockResolvedValueOnce([])
  await expect(associate('space', 'agent:reader')).resolves.toBeUndefined()
})
