import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { openKey, sealKey, upstreamScope } from './key-storage.js'

it('初始卡片、扩展卡片和业务地址分别绑定，禁止跨用途或更换路径', () => {
  const access = {
    cardAuthenticated: true,
    cardUrl: 'https://example.test/card',
    extendedUrl: 'https://example.test/discovery',
  }
  const url = 'https://example.test/rpc'
  const cipher = sealKey('upstream', upstreamScope('a', url, access), randomUUID())
  for (const patch of [
    { cardAuthenticated: false },
    { cardUrl: url },
    { extendedUrl: url },
    { cardUrl: access.extendedUrl, extendedUrl: access.cardUrl },
  ]) {
    expect(() =>
      openKey('upstream', upstreamScope('a', url, { ...access, ...patch }), cipher),
    ).toThrow()
  }
})

it('上游令牌密文绑定用途、智能体和完整 RPC 地址', () => {
  const token = randomUUID()
  const binding = 'a:https://example.test/rpc'
  const cipher = sealKey('upstream', binding, token)
  expect(cipher.includes(token)).toBe(false)
  expect(openKey('upstream', binding, cipher) === token).toBe(true)
  expect(() => openKey('agent', binding, cipher)).toThrow()
  expect(() => openKey('upstream', 'b:https://example.test/rpc', cipher)).toThrow()
  expect(() => openKey('upstream', binding + '/other', cipher)).toThrow()
})
