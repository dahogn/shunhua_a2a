import { message } from './language.js'
import { randomBytes } from 'node:crypto'
import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { privateGatewayValue } from '@shunhua/a2a'
import type { PlatformUser } from '@shunhua/contracts'
import { betterAuth } from 'better-auth'
import { prismaAdapter } from 'better-auth/adapters/prisma'
import {
  APIError,
  createAuthMiddleware,
  createEmailVerificationToken,
  getSessionFromCtx,
  isAPIError,
} from 'better-auth/api'
import { fromNodeHeaders } from 'better-auth/node'
import type { Request } from 'express'
import { Database } from './database.js'
import { checkSignup, recordLogin } from './identity.js'
import { mail, mailReady } from './mail.js'

const baseURL = process.env.BETTER_AUTH_URL || 'http://127.0.0.1:5173'
const origin = new URL(baseURL)
const secret = process.env.BETTER_AUTH_SECRET || randomBytes(48).toString('base64url')
export const origins = [origin.origin]
if (origin.hostname === '127.0.0.1') origins.push(`http://localhost:${origin.port}`)

export const profile = { id: true, name: true, email: true } as const
const platformProfile = {
  ...profile,
  role: true,
  disabled: true,
  emailVerified: true,
  mustChangePassword: true,
} as const

function displayName(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (privateGatewayValue.test(name))
    throw new APIError('BAD_REQUEST', { message: message('姓名不能包含密钥') })
  if (!name || name.length > 64)
    throw new APIError('BAD_REQUEST', { message: message('姓名长度应为 1 至 64 个字符') })
  return name
}

function createAuth(db: Database, requireEmailVerification = false) {
  async function clearResetLinks(id: string) {
    await db.verification.deleteMany({
      where: { value: id, identifier: { startsWith: 'reset-password:' } },
    })
  }
  return betterAuth({
    database: prismaAdapter(db, { provider: 'postgresql', transaction: true }),
    baseURL,
    trustedOrigins: origins,
    secret,
    emailAndPassword: {
      enabled: true,
      requireEmailVerification,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }, request) => {
        const delivery = mail(db, user.email, { kind: 'reset' }, '/login#reset=' + token)
        if (request) void delivery.catch(() => undefined)
        else await delivery
      },
      onPasswordReset: async ({ user }) => {
        await db.user.updateMany({ where: { id: user.id }, data: { mustChangePassword: false } })
        await clearResetLinks(user.id)
      },
    },
    emailVerification: {
      afterEmailVerification: async (user) => {
        await clearResetLinks(user.id)
      },
      sendVerificationEmail: async ({ user, token }) => {
        await mail(db, user.email, { kind: 'verify' }, '/login#verify=' + token)
      },
    },
    rateLimit: { enabled: true },
    advanced: { ipAddress: { ipAddressHeaders: ['x-real-ip'] } },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-up/email' && typeof ctx.body?.email === 'string') {
          await checkSignup(db, ctx.body.email.toLowerCase(), ctx.body.invitation)
        }
        if (
          ['/request-password-reset', '/send-verification-email'].includes(ctx.path) &&
          !(await mailReady(db))
        )
          throw new APIError('BAD_REQUEST', { message: message('请先配置平台邮件服务') })
        if (ctx.path !== '/update-user' && ctx.path !== '/change-password') return
        const session = await getSessionFromCtx(ctx)
        if (!session) throw new APIError('UNAUTHORIZED')
        // 另一个标签页可能已切换账号。只接受当前页面为本账号提交的设置。
        if (ctx.headers?.get('x-shunhua-viewer') !== session.user.id)
          throw new APIError('FORBIDDEN', { message: message('登录账号已更改，请刷新页面') })
        const user = await db.user.findUnique({
          where: { id: session.user.id },
          select: { disabled: true, mustChangePassword: true },
        })
        if (!user || user.disabled)
          throw new APIError('FORBIDDEN', { message: message('账号已停用') })
        if (ctx.path === '/update-user') {
          if (user.mustChangePassword)
            throw new APIError('FORBIDDEN', { message: message('请先修改初始密码') })
          if (Object.keys(ctx.body ?? {}).some((key) => key !== 'name'))
            throw new APIError('BAD_REQUEST', { message: message('仅可修改显示名称') })
          return { context: { body: { name: displayName(ctx.body?.name) } } }
        }
        if (ctx.body?.currentPassword === ctx.body?.newPassword)
          throw new APIError('BAD_REQUEST', { message: message('新密码不能与当前密码相同') })
        return { context: { body: { revokeOtherSessions: true } } }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const result = ctx.context.returned
        const entered = typeof ctx.body?.email === 'string' ? ctx.body.email.toLowerCase() : ''
        const account =
          !isAPIError(result) && result && typeof result === 'object' && 'user' in result
            ? result.user
            : null
        if (ctx.path === '/sign-in/email' && entered)
          await recordLogin(db, entered, Boolean(account), ctx.headers)
        if (
          !account ||
          typeof account !== 'object' ||
          !('id' in account) ||
          typeof account.id !== 'string'
        )
          return
        // 会话只通过 Better Auth 的 HttpOnly Cookie 交付。
        if (ctx.path === '/change-password') {
          await clearResetLinks(account.id)
          await db.user.updateMany({
            where: { id: account.id, mustChangePassword: true },
            data: { mustChangePassword: false },
          })
          return ctx.json({ status: true })
        }
        if (ctx.path === '/sign-up/email') {
          if (entered) await db.registrationInvite.deleteMany({ where: { email: entered } })
          if (requireEmailVerification) return ctx.json({ verify: true })
          if (entered) await recordLogin(db, entered, true, ctx.headers)
        }
        if (ctx.path === '/sign-in/email' || ctx.path === '/sign-up/email')
          return ctx.json({ user: account })
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({ data: { ...user, name: displayName(user.name) } }),
        },
      },
      session: {
        create: {
          before: async (session) => {
            const user = await db.user.findUnique({
              where: { id: session.userId },
              select: { disabled: true },
            })
            if (user?.disabled) throw new APIError('FORBIDDEN', { message: message('账号已停用') })
          },
        },
      },
    },
  })
}

type SignedRequest = Request & { viewer: PlatformUser; viewerSession: string }
export const ViewerSession = createParamDecorator(
  (_, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<SignedRequest>().viewerSession,
)
export const Viewer = createParamDecorator(
  (_, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<SignedRequest>().viewer,
)

@Injectable()
export class Auth implements CanActivate {
  readonly provider: ReturnType<typeof createAuth>
  readonly verified: ReturnType<typeof createAuth>
  constructor(@Inject(Database) private readonly db: Database) {
    this.provider = createAuth(db)
    this.verified = createAuth(db, true)
  }
  async requestEmailChange(user: Pick<PlatformUser, 'id' | 'email'>, newEmail: string) {
    const token = await createEmailVerificationToken(secret, user.email, newEmail, 3600, {
      userId: user.id,
      requestType: 'change-email-confirmation',
    })
    await mail(this.db, user.email, { kind: 'change', newEmail }, '/login#change=' + token)
  }
  async resolveViewer(headers: Request['headers']) {
    const session = await this.provider.api.getSession({
      headers: fromNodeHeaders(headers),
    })
    if (!session) return null
    const viewer = await this.db.user.findUnique({
      where: { id: session.user.id },
      select: platformProfile,
    })
    if (!viewer || viewer.disabled) return null
    return { viewer, viewerSession: session.session.id }
  }
  async canActivate(ctx: ExecutionContext) {
    const request = ctx.switchToHttp().getRequest<SignedRequest>()
    const identity = await this.resolveViewer(request.headers)
    if (!identity) throw new UnauthorizedException()
    if (identity.viewer.mustChangePassword && request.route?.path !== '/api/me')
      throw new ForbiddenException('请先修改初始密码')
    request.viewer = identity.viewer
    request.viewerSession = identity.viewerSession
    return true
  }
}
