import { randomUUID } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { candidate, publicSettings, testMail } from '../src/mail.js'

const form = {
  host: 'smtp.example.edu',
  port: 465,
  secure: true,
  username: 'sender@example.edu',
  password: randomUUID(),
  senderEmail: 'sender@example.edu',
  senderName: 'Shunhua',
  revision: null,
}

test('SMTP 密码仅用于获授权的服务与账号，修改发件人可保留凭证', () => {
  const saved = candidate(null, form)
  const view = publicSettings(saved)
  expect(view.hasPassword).toBe(true)
  expect(JSON.stringify(saved).includes(form.password)).toBe(false)
  expect('passwordCipher' in view || 'password' in view).toBe(false)
  const edit = { ...form, password: '', revision: view.revision }
  const renamed = candidate(saved, { ...edit, senderName: '科研平台' })
  expect(renamed.passwordCipher === saved.passwordCipher).toBe(true)
  expect(() => candidate(renamed, edit)).toThrow(/已变化/)
  for (const change of [
    { host: 'other.example.edu' },
    { port: 587 },
    { secure: false },
    { username: 'other' },
  ])
    expect(() => candidate(saved, { ...edit, ...change })).toThrow(/重新输入/)
})

test('SMTP 只接受结构化配置，未放行的内网目标在连接前拒绝', async () => {
  for (const change of [
    { host: 'smtp://host' },
    { senderName: 'a\r\nBcc: user@example.edu' },
    { tls: { rejectUnauthorized: false } },
  ])
    expect(() => candidate(null, { ...form, ...change })).toThrow(/格式/)
  vi.stubEnv('TRUSTED_SMTP_SERVERS', '127.0.0.1:587')
  try {
    await expect(testMail(candidate(null, { ...form, host: '127.0.0.1' }))).rejects.toThrow(
      /内网邮件服务器/,
    )
  } finally {
    vi.unstubAllEnvs()
  }
})
