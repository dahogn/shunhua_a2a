import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { BadRequestException, ConflictException } from '@nestjs/common'
import { isPublicAddress } from '@shunhua/a2a'
import { sameMailAccount, type MailSettings } from '@shunhua/contracts'
import { message, english } from './language.js'
import { APIError } from 'better-auth/api'
import { createTransport } from 'nodemailer'
import { z } from 'zod'
import { openKey, sealKey } from './key-storage.js'
import type { Prisma, MailSettings as Stored } from './generated/prisma/client.js'

type Reader = Pick<Prisma.TransactionClient, 'mailSettings'>
export const mailId = { id: 'platform' }
const line = z
  .string()
  .trim()
  .max(254)
  .regex(/^[^\0\r\n]*$/)
  .refine((v) => !/shu_(user|agent)_[\w-]{43}/i.test(v))
const input = z.strictObject({
  host: line.toLowerCase().pipe(z.union([z.hostname(), z.ipv4(), z.ipv6()])),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  username: line,
  password: z
    .string()
    .max(1024)
    .regex(/^[^\0\r\n]*$/),
  senderEmail: line.pipe(z.email()),
  senderName: line.max(80),
  revision: z.uuid().nullable(),
})

export async function mailReady(db: Reader) {
  return Boolean(await db.mailSettings.findUnique({ where: mailId, select: { id: true } }))
}

export function publicSettings(row: Stored): MailSettings {
  const { host, port, secure, username, senderEmail, senderName, revision } = row
  return {
    host,
    port,
    secure,
    username,
    senderEmail,
    senderName,
    revision,
    hasPassword: !!row.passwordCipher,
  }
}

function scope(row: Pick<Stored, 'host' | 'port' | 'secure' | 'username'>) {
  return JSON.stringify([row.host, row.port, row.secure, row.username])
}

export function checkRevision(row: Pick<Stored, 'revision'> | null, revision: unknown) {
  if ((row?.revision ?? null) !== revision)
    throw new ConflictException('邮件配置已变化，请刷新后重试')
}

export function candidate(current: Stored | null, body: unknown): Stored {
  const parsed = input.safeParse(body)
  if (!parsed.success) throw new BadRequestException('请检查 SMTP 服务器、端口、账号和发件人格式')
  const { password, revision, ...fields } = parsed.data
  checkRevision(current, revision)
  if (password && !fields.username) throw new BadRequestException('请填写 SMTP 登录账号')
  const passwordCipher = password
    ? sealKey('smtp', scope(fields), password)
    : current && sameMailAccount(current, fields)
      ? current.passwordCipher
      : null
  if (fields.username && !passwordCipher)
    throw new BadRequestException(
      '请填写密码或授权码。更换服务器、端口、加密方式或账号后需重新输入。',
    )
  return { ...mailId, ...fields, revision: randomUUID(), passwordCipher }
}

async function transport(row: Stored) {
  const { host, port, secure, username, passwordCipher } = row
  const trusted = process.env.TRUSTED_SMTP_SERVERS?.split(',').some(
    (v) => v.trim().toLowerCase() === host + ':' + port,
  )
  const addresses = await lookup(host, { all: true, order: 'ipv4first' })
  if (!addresses.length || (!trusted && addresses.some((a) => !isPublicAddress(a.address))))
    throw new BadRequestException('内网邮件服务器需由部署人员放行对应的主机和端口')
  // 只连接已核对的 IP。TLS 使用原始主机名校验证书，密码跟随特定服务和账号。
  return createTransport({
    host: addresses[0].address,
    port,
    secure,
    requireTLS: !secure,
    tls: { servername: isIP(host) ? undefined : host, rejectUnauthorized: true },
    auth: passwordCipher
      ? { user: username, pass: openKey('smtp', scope(row), passwordCipher) }
      : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
}

async function send(row: Stored, to: string, subject: string, text: string) {
  const smtp = await transport(row)
  const result = await smtp.sendMail({
    from: { name: row.senderName, address: row.senderEmail },
    to: { name: '', address: to },
    subject: 'Shunhua · ' + subject,
    text,
  })
  if (!result.accepted?.length) throw new Error()
}

export async function testMail(row: Stored, recipient?: string) {
  try {
    if (recipient)
      await send(
        row,
        recipient,
        english() ? 'Test email' : '发信测试',
        english()
          ? 'A platform admin sent this SMTP test. Receiving it confirms that the configured sender can deliver mail to this address.'
          : '这是一封由平台管理员发起的 SMTP 测试邮件。收到此邮件说明当前发件地址可以投递到本邮箱。',
      )
    else await (await transport(row)).verify()
  } catch (error) {
    if (error instanceof BadRequestException) throw error
    const code = error instanceof Error && 'code' in error ? error.code : ''
    if (code === 'EAUTH') throw new BadRequestException('SMTP 登录失败，请检查账号及密码或授权码')
    if (code === 'EENVELOPE' || code === 'EMESSAGE')
      throw new BadRequestException('邮件被拒收，请检查发件地址、收件邮箱及服务商发信权限')
    throw new BadRequestException('SMTP 连接失败，请检查服务器、端口、加密方式及证书')
  }
}

const webOrigin = new URL(process.env.BETTER_AUTH_URL || 'http://127.0.0.1:5173').origin
type Action = { kind: 'verify' | 'invite' | 'reset' } | { kind: 'change'; newEmail: string }

function mailText(action: Action) {
  switch (action.kind) {
    case 'verify':
      return english()
        ? [
            'Verify your email',
            'Open the link within one hour to verify your sign-in email address.',
          ]
        : ['验证登录邮箱', '请在一小时内打开链接确认登录邮箱。']
    case 'invite':
      return english()
        ? [
            'Invitation to Shunhua',
            'You’ve been invited to join Shunhua. Register with this email address within seven days.',
          ]
        : ['邀请注册', '你已获邀加入 Shunhua，请在七天内使用本邮箱注册。']
    case 'reset':
      return english()
        ? ['Reset your password', 'Open the link within one hour to set a new password.']
        : ['重置密码', '请在一小时内打开链接设置新密码。']
    case 'change':
      return english()
        ? [
            'Confirm email change',
            `An admin requested a change to your sign-in email address. Confirm the change to ${action.newEmail} within one hour, then verify the new address.`,
          ]
        : [
            '确认更改邮箱',
            `管理员申请将登录邮箱改为 ${action.newEmail}。请在一小时内确认，随后还须在新邮箱中完成验证。`,
          ]
  }
}

export async function mail(db: Reader, to: string, action: Action, path: string) {
  const row = await db.mailSettings.findUnique({ where: mailId })
  if (!row) throw new APIError('BAD_REQUEST', { message: message('请先配置平台邮件服务') })
  try {
    const [subject, body] = mailText(action)
    const warning = english()
      ? 'If you did not request this, ignore this email. Do not forward the link.'
      : '若非本人操作，请忽略此邮件，勿转发此链接。'
    await send(row, to, subject, [body, webOrigin + path, warning].join('\n\n'))
  } catch {
    throw new APIError('BAD_REQUEST', { message: message('邮件发送失败，请检查邮件服务后重试') })
  }
}
