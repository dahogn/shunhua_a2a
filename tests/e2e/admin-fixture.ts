import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { register } from './signup.js'

const temporary = new Map<string, string>()

export async function registerAdmin(page: Page) {
  if (process.env.WEB_URL) throw new Error('管理员夹具仅用于 Playwright 本地服务')
  const email = 'admin-e2e-' + randomUUID() + '@example.test'
  const password = randomUUID()
  const registration = await register(page, { email, password, name: '临时平台管理员' })
  expect(registration.ok()).toBe(true)
  const id: string = (await registration.json()).user.id
  temporary.set(id, email)
  execFileSync(process.execPath, ['apps/api/dist/grant-admin.js', id], { stdio: 'ignore' })
  return { id, email, password }
}

export async function releaseAdmin(id: string) {
  const email = temporary.get(id)
  if (process.env.WEB_URL || !email) throw new Error('只能清退本次创建的临时管理员')
  const { Database } = await import('../../apps/api/dist/database.js')
  const db = new Database()
  try {
    await db.user.updateMany({ where: { id, email }, data: { role: 'USER', disabled: true } })
    await db.session.deleteMany({ where: { userId: id } })
    temporary.delete(id)
  } finally {
    await db.$disconnect()
  }
}
