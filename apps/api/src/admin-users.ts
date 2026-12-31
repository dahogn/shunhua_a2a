import { randomUUID } from 'node:crypto'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common'
import { privateGatewayValue } from '@shunhua/a2a'
import {
  adminBatchStatus,
  adminChangeUser,
  adminCreateUser,
  adminRevoke,
  profileLabels,
} from '@shunhua/contracts'
import { hashPassword } from 'better-auth/crypto'
import { adminWrite, audit } from './admin.js'
import type { Database } from './database.js'
import { Prisma } from './generated/prisma/client.js'
import { revokedKey } from './key-storage.js'

type Tx = Prisma.TransactionClient
const keys = Object.keys(profileLabels) as (keyof typeof profileLabels)[]

function checkName(name: string) {
  if (privateGatewayValue.test(name)) throw new BadRequestException('姓名不能包含密钥')
}

export async function createUser(db: Database, actorId: string, body: unknown) {
  const input = adminCreateUser.safeParse(body)
  if (!input.success)
    throw new BadRequestException('请核对姓名、邮箱、临时密码（8 至 128 位）和资料长度')
  const { email, password, ...profile } = input.data
  checkName(profile.name)
  const id = randomUUID()
  const hashed = await hashPassword(password)
  try {
    return await adminWrite(db, actorId, async (tx) => {
      await tx.user.create({
        data: {
          id,
          email,
          ...profile,
          mustChangePassword: true,
          accounts: {
            create: { id: randomUUID(), providerId: 'credential', accountId: id, password: hashed },
          },
        },
        select: { id: true },
      })
      await tx.registrationInvite.deleteMany({ where: { email } })
      await audit(tx, actorId, id, '创建用户', email)
      return { id }
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw new ConflictException('该邮箱已注册')
    throw error
  }
}

export function changeUsers(db: Database, actorId: string, body: unknown) {
  const input = adminBatchStatus.safeParse(body)
  if (!input.success) throw new BadRequestException('每次可管理 1 至 100 名用户，请检查停用条件')
  return adminWrite(db, actorId, (tx) => status(tx, actorId, input.data))
}

async function status(
  tx: Tx,
  actorId: string,
  { ids, disabled, disabledUntil, reason }: ReturnType<typeof adminBatchStatus.parse>,
) {
  if (ids.includes(actorId)) throw new ForbiddenException('不能停用自己的账号')
  if (disabledUntil && (!disabled || Date.parse(disabledUntil) <= Date.now()))
    throw new BadRequestException('停用截止时间需晚于当前时间')
  const until = disabledUntil ? new Date(disabledUntil) : null
  const targets = await tx.$queryRaw<
    { id: string; disabled: boolean; disabledUntil: Date | null }[]
  >`
    SELECT id, disabled, "disabledUntil" FROM "User"
    WHERE id IN (${Prisma.join(ids)}) AND role = 'USER' AND "departedAt" IS NULL
    ORDER BY id FOR UPDATE`
  if (targets.length !== ids.length)
    throw new ConflictException('请仅选择未离开的普通用户，刷新后重试')
  const id = { in: ids }
  await tx.user.updateMany({
    where: { id },
    data: { disabled, disabledReason: disabled ? (reason ?? null) : null, disabledUntil: until },
  })
  if (disabled) await tx.session.deleteMany({ where: { userId: id } })
  const label = (disabled: boolean, until: Date | null) =>
    disabled ? (until ? '停用至 ' + until.toISOString() : '停用') : '正常'
  await tx.adminLog.createMany({
    data: targets.map((user) => ({
      actorId,
      targetId: user.id,
      action: disabled ? '停用账号' : '恢复账号',
      detail: label(user.disabled, user.disabledUntil) + ' → ' + label(disabled, until),
      reason,
    })),
  })
  return { count: targets.length }
}

async function target(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`
  const user = await tx.user.findUnique({
    where: { id },
    select: {
      departedAt: true,
      role: true,
      disabled: true,
      name: true,
      studentNo: true,
      department: true,
      affiliation: true,
      identityType: true,
      note: true,
    },
  })
  if (!user) throw new NotFoundException('用户不存在')
  if (user.departedAt) throw new ConflictException('该用户已离开')
  return user
}

export function changeUser(db: Database, actorId: string, id: string, body: unknown) {
  const input = adminChangeUser.safeParse(body)
  if (!input.success) throw new BadRequestException('请检查资料长度、角色或停用条件')
  const change = input.data
  if ('name' in change) checkName(change.name)
  return adminWrite(db, actorId, async (tx) => {
    if ('disabled' in change) return status(tx, actorId, { ids: [id], ...change })
    const user = await target(tx, id)
    if ('mustChangePassword' in change) {
      if (user.role !== 'USER' || user.disabled)
        throw new ConflictException('仅可要求正常的普通用户修改密码')
      await tx.user.update({ where: { id }, data: change, select: { id: true } })
      await tx.session.deleteMany({ where: { userId: id } })
      await audit(tx, actorId, id, '要求下次登录修改密码')
    } else if ('role' in change) {
      if (id === actorId) throw new ForbiddenException('不能修改自己的平台角色')
      if (user.disabled) throw new ConflictException('请先恢复账号再修改平台角色')
      if (change.role === user.role) throw new ConflictException('平台角色已变更，请刷新')
      await tx.user.update({ where: { id }, data: change, select: { id: true } })
      await tx.session.deleteMany({ where: { userId: id } })
      await audit(tx, actorId, id, '变更平台角色', user.role + ' → ' + change.role)
    } else {
      const edits = keys.filter((key) => change[key] !== undefined && user[key] !== change[key])
      if (edits.length) {
        await tx.user.update({ where: { id }, data: change, select: { id: true } })
        const detail = edits.map((key) => [profileLabels[key], user[key], change[key]])
        await audit(tx, actorId, id, '编辑资料', JSON.stringify(detail))
      }
    }
    return { id }
  })
}

export function revokeAccess(db: Database, actorId: string, userId: string, body: unknown) {
  const input = adminRevoke.safeParse(body)
  if (!input.success) throw new BadRequestException('请指定会话或个人密钥')
  const { kind, id } = input.data
  return adminWrite(db, actorId, async (tx) => {
    await target(tx, userId)
    const session = kind === 'session'
    const { count } = session
      ? await tx.session.deleteMany({ where: { userId, id } })
      : await tx.spaceMember.updateMany({
          where: { userId, spaceId: id, keyHash: { not: null } },
          data: revokedKey(),
        })
    if (!count && id) throw new NotFoundException(session ? '会话不存在' : '个人密钥不存在')
    const detail = !session && id ? '空间 ' + id : (id ? '单个' : '全部') + '（' + count + '）'
    await audit(tx, actorId, userId, session ? '强制退出登录' : '撤销个人密钥', detail)
    return { count }
  })
}
