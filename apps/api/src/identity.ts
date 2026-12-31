import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { revokeSession, type AccountSecurity } from '@shunhua/contracts'
import { message } from './language.js'
import { APIError } from 'better-auth/api'
import { mailReady } from './mail.js'
import type { Database } from './database.js'
import { maskText } from './observation.js'

export function inviteHash(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export async function registration(db: Database) {
  const policy = await db.registrationPolicy.findUnique({ where: { id: 'platform' } })
  return {
    mode: policy?.mode ?? 'OPEN',
    domains: policy?.domains ?? [],
    requireVerified: policy?.requireVerified ?? false,
    mail: await mailReady(db),
  }
}

export function allowedDomain(email: string, domains: string[]) {
  return !domains.length || domains.includes(email.slice(email.lastIndexOf('@') + 1).toLowerCase())
}

export async function checkSignup(db: Database, email: string, token: unknown) {
  const { mode, domains } = await registration(db)
  if (mode === 'CLOSED') throw new APIError('FORBIDDEN', { message: message('平台已关闭注册') })
  if (!allowedDomain(email, domains))
    throw new APIError('FORBIDDEN', { message: message('请使用允许的邮箱域名注册') })
  if (mode === 'OPEN' && !token) return
  const valid =
    typeof token === 'string' &&
    token.length === 43 &&
    (await db.registrationInvite.findUnique({
      where: { email, tokenHash: inviteHash(token), expiresAt: { gt: new Date() } },
      select: { id: true },
    }))
  if (!valid)
    throw new APIError('FORBIDDEN', { message: message('请使用与邮箱匹配的有效邀请链接注册') })
}

function redact(value: string) {
  return value.replace(/shu_(user|agent)_[\w-]{43}/gi, '[已隐藏]')
}

export function cleanAgent(value: string | null): string | null {
  return value ? maskText(redact(value)).slice(0, 320) : null
}

export async function accountSecurity(
  db: Database,
  userId: string,
  current: string,
): Promise<AccountSecurity> {
  const fields = { id: true, createdAt: true, ipAddress: true, userAgent: true } as const
  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
  const [sessions, logins] = await db.$transaction(
    [
      db.session.findMany({
        where: { userId, expiresAt: { gt: new Date() } },
        select: { ...fields, expiresAt: true },
        orderBy,
      }),
      db.loginLog.findMany({
        where: { userId },
        select: { ...fields, success: true },
        orderBy,
        take: 10,
      }),
    ],
    { isolationLevel: 'RepeatableRead' },
  )
  const index = sessions.findIndex((session) => session.id === current)
  if (index < 0) throw new UnauthorizedException()
  if (index > 0) sessions.unshift(...sessions.splice(index, 1))
  const details = (row: (typeof logins)[number] | (typeof sessions)[number]) => ({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    ipAddress: row.ipAddress && isIP(row.ipAddress) ? row.ipAddress : null,
    userAgent: cleanAgent(row.userAgent),
  })
  return {
    sessions: sessions.map((row) => ({
      ...details(row),
      current: row.id === current,
      expiresAt: row.expiresAt.toISOString(),
    })),
    logins: logins.map((row) => ({ ...details(row), success: row.success })),
  }
}

export function signOutOthers(db: Database, userId: string, current: string, body: unknown) {
  const input = revokeSession.safeParse(body)
  if (!input.success) throw new BadRequestException('请选择要退出的其他登录会话')
  const target = 'id' in input.data ? input.data.id : undefined
  if (target === current) throw new BadRequestException('请选择要退出的其他登录会话')
  return db.$transaction(async (tx) => {
    // 同一账号的多个浏览器互相退出时，后取得锁的请求必须仍持有有效会话。
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`
    const expiresAt = { gt: new Date() }
    const active = await tx.session.findUnique({
      where: {
        userId,
        id: current,
        expiresAt,
        user: { disabled: false, mustChangePassword: false },
      },
      select: { id: true },
    })
    if (!active) throw new UnauthorizedException()
    const result = await tx.session.deleteMany({
      where: { userId, id: target ?? { not: current }, expiresAt },
    })
    if (target && !result.count) throw new NotFoundException('会话不存在')
    return result
  })
}

// 仅保存登录归属和请求元数据。登录表单、Cookie 和原始请求头不进入日志。
export async function recordLogin(
  db: Database,
  email: string,
  success: boolean,
  headers?: Headers,
) {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } })
  const ip = headers?.get('x-real-ip') || ''
  const event = {
    email: redact(email).slice(0, 254),
    success,
    userId: user?.id,
    ipAddress: isIP(ip) ? ip : null,
    userAgent: cleanAgent(headers?.get('user-agent') ?? null),
  }
  await db.$transaction(async (tx) => {
    if (success && user)
      await tx.user.updateMany({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
    await tx.loginLog.create({ data: event })
  })
}
