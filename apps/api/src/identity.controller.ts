import { randomBytes } from 'node:crypto'
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common'
import type { PlatformUser } from '@shunhua/contracts'
import { z } from 'zod'
import { audit, adminWrite } from './admin.js'
import { Auth, Viewer } from './auth.js'
import { Database } from './database.js'
import { allowedDomain, inviteHash, registration } from './identity.js'
import {
  candidate,
  checkRevision,
  mail,
  mailId,
  mailReady,
  publicSettings,
  testMail,
} from './mail.js'

const address = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) })
const policyInput = z.strictObject({
  mode: z.enum(['OPEN', 'INVITE', 'CLOSED']),
  domains: z.array(z.string().trim().toLowerCase().pipe(z.hostname().max(253))).max(100),
  requireVerified: z.boolean(),
})
const inviteView = { id: true, email: true, createdAt: true, expiresAt: true }

function readEmail(body: unknown) {
  const parsed = address.safeParse(body)
  if (!parsed.success || /shu_(user|agent)_[\w-]{43}/.test(parsed.data.email))
    throw new BadRequestException('请输入有效的邮箱')
  return parsed.data.email
}
async function checkMail(db: Database) {
  if (!(await mailReady(db))) throw new BadRequestException('请先配置平台邮件服务')
}
function deliveryFailure() {
  return new BadRequestException('邮件发送失败，请检查邮件服务后重试')
}

@Controller()
export class RegistrationController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Auth) private readonly auth: Auth,
  ) {}

  @Get('registration')
  policy() {
    return registration(this.db)
  }

  @Post('auth/confirm-email')
  async confirm(@Body() data: unknown) {
    const input = z.object({ token: z.string().min(1).max(4096) }).safeParse(data)
    if (!input.success) throw new BadRequestException('邮箱验证链接无效')
    try {
      await this.auth.provider.api.verifyEmail({ query: input.data })
      return { status: true }
    } catch {
      throw new BadRequestException('验证失败，请检查链接是否过期、邮箱是否可用后重试')
    }
  }
}

@Controller('admin')
@UseGuards(Auth)
export class IdentityController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Auth) private readonly auth: Auth,
  ) {}
  private timer?: NodeJS.Timeout

  onModuleInit() {
    const restore = async () => {
      try {
        await this.db.$transaction(async (tx) => {
          const restored = await tx.user.updateManyAndReturn({
            where: { disabled: true, departedAt: null, disabledUntil: { lte: new Date() } },
            data: { disabled: false, disabledReason: null, disabledUntil: null },
            select: { id: true },
          })
          if (restored.length)
            await tx.adminLog.createMany({
              data: restored.map(({ id }) => ({
                actorId: 'system',
                targetId: id,
                action: '定时恢复账号',
              })),
            })
        })
      } catch {
        Logger.warn('定时恢复账号未完成，将在下一轮重试', 'Identity')
      }
    }
    this.timer = setInterval(restore, 10000)
    void restore()
  }

  onModuleDestroy() {
    clearInterval(this.timer)
  }

  @Get('mail')
  async settings(@Viewer() user: PlatformUser) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    const row = await this.db.mailSettings.findUnique({ where: mailId })
    return { settings: row ? publicSettings(row) : null }
  }

  @Post('mail/test')
  async test(@Viewer() user: PlatformUser, @Body() body: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    const row = candidate(await this.db.mailSettings.findUnique({ where: mailId }), body)
    await testMail(row, user.email)
    await adminWrite(this.db, user.id, (tx) =>
      audit(tx, user.id, user.id, '发送 SMTP 测试邮件', row.senderEmail),
    )
    return { accepted: true }
  }

  @Put('mail')
  async configure(@Viewer() user: PlatformUser, @Body() body: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    const current = await this.db.mailSettings.findUnique({ where: mailId })
    const row = candidate(current, body)
    await testMail(row)
    return adminWrite(this.db, user.id, async (tx) => {
      checkRevision(await tx.mailSettings.findUnique({ where: mailId }), current?.revision ?? null)
      await tx.mailSettings.upsert({ where: mailId, update: row, create: row })
      await audit(
        tx,
        user.id,
        null,
        '配置邮件服务',
        row.host + ':' + row.port + ' · ' + row.senderEmail,
      )
      return { settings: publicSettings(row) }
    })
  }

  @Delete('mail')
  removeSettings(@Viewer() user: PlatformUser, @Body('revision') revision: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return adminWrite(this.db, user.id, async (tx) => {
      const policy = await tx.registrationPolicy.findUnique({ where: mailId })
      if (policy?.requireVerified || policy?.mode === 'INVITE')
        throw new ConflictException('请先关闭登录邮箱验证，并将注册方式改为开放或关闭注册')
      const row = await tx.mailSettings.findUnique({ where: mailId })
      if (!row) throw new NotFoundException('邮件服务尚未配置')
      checkRevision(row, revision)
      await tx.mailSettings.delete({ where: mailId })
      await audit(tx, user.id, null, '移除邮件服务', row.senderEmail)
    })
  }

  @Patch('registration')
  async update(@Viewer() user: PlatformUser, @Body() body: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    const input = policyInput.safeParse(body)
    if (!input.success)
      throw new BadRequestException('请检查注册方式和域名，每个域名仅填写 @ 后的部分')

    const data = { ...input.data, domains: [...new Set(input.data.domains)] }
    return adminWrite(this.db, user.id, async (tx) => {
      const ready = await mailReady(tx)
      if ((data.mode === 'INVITE' || data.requireVerified) && !ready)
        throw new BadRequestException('请先配置平台邮件服务')
      const previous = await tx.registrationPolicy.findUnique({ where: { id: 'platform' } })
      if (data.requireVerified && !previous?.requireVerified) {
        const verified = await tx.user.findUnique({
          where: { id: user.id, emailVerified: true },
          select: { id: true },
        })
        if (!verified)
          throw new BadRequestException('请先在「设置 → 个人资料」验证自己的邮箱，以免下次无法登录')
      }
      await tx.registrationPolicy.upsert({ where: { id: 'platform' }, create: data, update: data })
      await audit(tx, user.id, null, '变更注册策略', JSON.stringify({ previous, current: data }))
      return { ...data, mail: ready }
    })
  }

  @Get('invitations')
  list(@Viewer() user: PlatformUser) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    return this.db.registrationInvite.findMany({
      select: inviteView,
      orderBy: { createdAt: 'desc' },
    })
  }

  @Post('invitations')
  async invite(@Viewer() user: PlatformUser, @Body() body: unknown) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    await checkMail(this.db)
    const email = readEmail(body)
    const token = randomBytes(32).toString('base64url')
    const tokenHash = inviteHash(token)
    const data = {
      tokenHash,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 86400000),
    }
    const row = await adminWrite(this.db, user.id, async (tx) => {
      const policy = await tx.registrationPolicy.findUnique({ where: { id: 'platform' } })
      if (policy?.mode === 'CLOSED') throw new ConflictException('请先开放注册或启用仅邀请注册')
      if (!allowedDomain(email, policy?.domains ?? []))
        throw new BadRequestException('邀请邮箱不在允许注册的域名内')
      if (await tx.user.findUnique({ where: { email }, select: { id: true } }))
        throw new ConflictException('该邮箱已注册')
      const row = await tx.registrationInvite.upsert({
        where: { email },
        create: { email, ...data },
        update: data,
        select: inviteView,
      })
      await audit(tx, user.id, null, '发起注册邀请', email)
      return row
    })
    try {
      const fragment = new URLSearchParams({ invitation: token, email })
      await mail(this.db, email, { kind: 'invite' }, '/register#' + fragment)
      return row
    } catch {
      await this.db.registrationInvite.deleteMany({ where: { tokenHash } })
      throw deliveryFailure()
    }
  }

  @Delete('invitations/:id')
  cancel(@Viewer() user: PlatformUser, @Param('id') id: string) {
    return adminWrite(this.db, user.id, async (tx) => {
      const invite = await tx.registrationInvite.findUnique({ where: { id }, select: inviteView })
      if (!invite) throw new NotFoundException('邀请不存在或已使用')
      await tx.registrationInvite.deleteMany({ where: { id } })
      await audit(tx, user.id, null, '撤回注册邀请', invite.email)
    })
  }

  @Post('users/:id/reset-password')
  reset(@Viewer() user: PlatformUser, @Param('id') id: string) {
    return this.send(user, id, 'reset-password')
  }

  @Post('users/:id/verify-email')
  verify(@Viewer() user: PlatformUser, @Param('id') id: string) {
    return this.send(user, id, 'verify-email')
  }

  @Post('users/:id/change-email')
  change(@Viewer() user: PlatformUser, @Param('id') id: string, @Body() body: unknown) {
    return this.send(user, id, 'change-email', body)
  }

  private async send(
    user: PlatformUser,
    id: string,
    action: 'change-email' | 'verify-email' | 'reset-password',
    body?: unknown,
  ) {
    if (user.role !== 'ADMIN') throw new ForbiddenException()
    await checkMail(this.db)
    const email = action === 'change-email' ? readEmail(body) : undefined
    const target = await adminWrite(this.db, user.id, async (tx) => {
      const target = await tx.user.findUnique({
        where: { id, disabled: false },
        select: { id: true, email: true, emailVerified: true },
      })
      if (!target) throw new NotFoundException('仅支持正常账号')
      if (action === 'verify-email' && target.emailVerified)
        throw new ConflictException('该邮箱已验证')
      if (email) {
        if (!target.emailVerified) throw new ConflictException('请先验证原邮箱')
        if (await tx.user.findUnique({ where: { email }, select: { id: true } }))
          throw new ConflictException('邮箱已被使用')
      }
      const label = email
        ? '申请修改邮箱'
        : action === 'verify-email'
          ? '发起邮箱验证'
          : '申请重置密码'
      await audit(tx, user.id, id, label, email ? target.email + ' → ' + email : target.email)
      return target
    })
    try {
      const body = { email: target.email }
      if (email) await this.auth.requestEmailChange(target, email)
      else if (action === 'verify-email')
        await this.auth.provider.api.sendVerificationEmail({ body })
      else await this.auth.provider.api.requestPasswordReset({ body })
      return { status: true }
    } catch {
      throw deliveryFailure()
    }
  }
}
