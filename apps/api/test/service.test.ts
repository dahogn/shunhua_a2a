import { expect, test } from 'vitest'
import { CardError } from '@shunhua/a2a'
import { classify, httpFailure } from '../src/diagnostics.js'
import { issue, digest, openKey } from '../src/key-storage.js'
import { health } from '../src/service-health.js'

test.each(['agent', 'user'] as const)('密文绑定 %s 身份并校验完整性', (kind) => {
  const data = issue(kind, 'owner')
  const key = openKey(kind, 'owner', data.keyCipher)
  expect(digest(key) === data.keyHash).toBe(true)
  expect(JSON.stringify(data).includes(key)).toBe(false)
  expect(() => openKey(kind, 'other', data.keyCipher)).toThrow()
  expect(() => openKey(kind, 'owner', data.keyCipher.slice(0, -6))).toThrow()
})

test('诊断只保留分类，区分网络、认证和协议问题', () => {
  for (const [code, reason] of Object.entries({
    ENOTFOUND: 'DNS',
    EAI_AGAIN: 'DNS',
    ECONNREFUSED: 'CONNECTION',
    ETIMEDOUT: 'TIMEOUT',
    CERT_HAS_EXPIRED: 'TLS',
  })) {
    const cause = Object.assign(new Error('private'), { code })
    expect(classify(new AggregateError([cause]))).toBe(reason)
  }
  expect(classify(new CardError('internal', 'POLICY'))).toBe('POLICY')
  expect(classify(new DOMException('timeout', 'TimeoutError'))).toBe('TIMEOUT')
  expect(classify(new SyntaxError('private'))).toBe('PROTOCOL')
  expect(httpFailure(401)).toBe('AUTH')
  expect(httpFailure(504)).toBe('TIMEOUT')
})

test('区分卡片异常、离线、过期和停用，探测成功不能证明上游认证成功', () => {
  const row = { checkedAt: new Date(), cardCheck: 'OK', rpcCheck: 'OK', disabled: false }
  expect(health(row).status).toBe('正常')
  expect(health({ ...row, checkedAt: new Date(0) }).status).toBe('未知')
  expect(health({ ...row, cardCheck: 'DNS' }).status).toBe('异常')
  expect(health({ ...row, rpcCheck: 'CONNECTION' }).status).toBe('离线')
  expect(health({ ...row, disabled: true }).status).toBe('已停用')
  expect(
    health(row, { targetId: 'a', failure: 'AUTH', finishedAt: new Date(Date.now() - 60000) })
      .status,
  ).toBe('异常')
})
