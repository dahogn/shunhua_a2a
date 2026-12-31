import type { Request, Response } from 'express'
import { expect, test, vi } from 'vitest'
import { incompatibleInterfaces, interfaceVersions } from '@shunhua/contracts'
import { message, requestLanguage } from './language.js'
import { mail } from './mail.js'

const deliveries = vi.hoisted(() => new Map<string, { subject: string; text: string }>())
vi.mock('node:dns/promises', async (original) => ({
  ...(await original<typeof import('node:dns/promises')>()),
  lookup: async () => [{ address: '1.1.1.1', family: 4 }],
}))
vi.mock('nodemailer', () => ({
  createTransport: () => ({
    sendMail: async (envelope: { to: { address: string }; subject: string; text: string }) => {
      deliveries.set(envelope.to.address, envelope)
      return { accepted: [envelope.to.address] }
    },
  }),
}))

test('协议不兼容时保留声明的协议和版本，提示中不包含服务地址与租户', () => {
  const item = {
    protocolVersion: '未声明',
    protocolBinding: 'JSONRPC',
    url: 'https://example.test',
    tenant: 'private',
  }
  const offered = interfaceVersions.parse([item, item, { ...item, protocolVersion: '0.2' }])
  expect(offered[0]).toEqual({ protocolVersion: '未声明', protocolBinding: 'JSONRPC' })
  expect(incompatibleInterfaces(offered, true)).toContain('Unspecified JSONRPC, 0.2 JSONRPC.')
  expect(incompatibleInterfaces(offered, false)).toContain('未声明 JSONRPC、0.2 JSONRPC，')
})

test('并发请求的校验提示和异步邮件使用各自的语言，链接保持原样', async () => {
  const ready = Promise.withResolvers<void>()
  const db = {
    mailSettings: {
      findUnique: async () => {
        await ready.promise
        return {
          host: 'mail.example.test',
          port: 465,
          secure: true,
          senderEmail: 'test@example.test',
          senderName: 'Test',
        }
      },
    },
  } as unknown as Parameters<typeof mail>[0]
  const run = (lang: 'zh' | 'en') =>
    new Promise<string>((resolve, reject) => {
      const req = { acceptsLanguages: () => lang } as unknown as Request
      const res = { vary: vi.fn() } as unknown as Response
      requestLanguage(req, res, () => {
        mail(db, lang + '@example.test', { kind: 'verify' }, '/login#verify=example').then(
          () => resolve(message('用户不存在')),
          reject,
        )
      })
    })
  const both = Promise.all([run('en'), run('zh')])
  ready.resolve()
  expect(await both).toEqual(['User not found', '用户不存在'])
  expect(deliveries.get('en@example.test')?.subject).toContain('Verify your email')
  expect(deliveries.get('en@example.test')?.text).toContain('within one hour')
  expect(deliveries.get('zh@example.test')?.subject).toContain('验证登录邮箱')
  for (const mail of deliveries.values()) expect(mail.text).toContain('/login#verify=example')
  expect(message('用户不存在')).toBe('用户不存在')
})
