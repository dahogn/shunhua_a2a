import { z } from 'zod/mini'
import type { PlatformUser, SpaceRole } from './index.js'

export const profileLabels = {
  name: '姓名',
  department: '部门',
  affiliation: '机构',
  identityType: '身份类型',
  studentNo: '工号',
  note: '备注',
} as const
export const profileEdits = z.array(
  z.tuple([z.enum(Object.values(profileLabels)), z.nullable(z.string()), z.nullable(z.string())]),
)

export type AdminUser = Required<PlatformUser> & {
  studentNo: string | null
  department: string | null
  affiliation: string | null
  identityType: string | null
  note: string | null
  createdAt: string
  lastLoginAt: string | null
  disabledReason: string | null
  disabledUntil: string | null
  departedAt: string | null
  spaceCount: number
  agentCount: number
}

export type AdminUserList = {
  items: AdminUser[]
  total: number
  stats: {
    total: number
    disabled: number
    active: number
    recent: number
    created: number
    departed: number
  }
}

type Log = { id: string; createdAt: string }
type LoginDetails = Log & { ipAddress: string | null; userAgent: string | null }
type LoginSession = LoginDetails & { expiresAt: string }
export type AccountSecurity = {
  sessions: (LoginSession & { current: boolean })[]
  logins: (LoginDetails & { success: boolean })[]
}

type Place = { spaceId: string; spaceName: string }
export type AdminUserDetail = AdminUser & {
  memberships: (Place & { role: SpaceRole; joinedAt: string })[]
  agents: (Place & { id: string; name: string; disabled: boolean })[]
  sessions: LoginSession[]
  keys: (Place & {
    keyCreatedAt: string | null
    keyUsedAt: string | null
    keyExpiresAt: string | null
  })[]
}

export type AdminLog = Log & {
  actorId: string
  actorEmail: string | null
  targetId: string | null
  targetEmail: string | null
  action: string
  detail: string | null
  reason: string | null
}
export type LoginLog = LoginDetails & {
  userId: string | null
  email: string
  success: boolean
}
export type AdminLogList<T extends AdminLog | LoginLog = AdminLog | LoginLog> = {
  items: T[]
  total: number
}

const positive = (max: number) => z.coerce.number().check(z.int(), z.gte(1), z.lte(max))
const line = (max: number, min = 0) =>
  z
    .string()
    .check(
      z.trim(),
      z.minLength(min),
      z.maxLength(max),
      z.regex(/^[^\0\r\n]*$/),
      z.regex(/^(?!.*shu_(?:user|agent)_[\w-]{43})/),
    )
const optionalText = (max = 64) =>
  z.optional(
    z.pipe(
      z.nullable(line(max)),
      z.transform((value) => value || null),
    ),
  )
const id = z.string().check(z.regex(/^[\w-]{1,128}$/))
const role = z.enum(['ADMIN', 'USER'])
const page = {
  page: z._default(positive(10000000), 1),
  pageSize: z._default(positive(100), 20),
  q: z.optional(line(255)),
}
export const adminUsersQuery = z.strictObject({
  ...page,
  role: z.optional(role),
  status: z.optional(z.enum(['active', 'disabled', 'departed'])),
  from: z.optional(z.iso.datetime()),
  to: z.optional(z.iso.datetime()),
  sort: z._default(z.enum(['createdAt', 'lastLoginAt', 'name', 'email']), 'createdAt'),
  order: z._default(z.enum(['asc', 'desc']), 'desc'),
})
export const adminLogsQuery = z.strictObject({
  ...page,
  kind: z.enum(['login', 'audit']),
  userId: z.optional(id),
})
const profile = {
  name: line(64, 1),
  studentNo: optionalText(),
  department: optionalText(),
  affiliation: optionalText(),
  identityType: optionalText(),
  note: optionalText(500),
}
export const adminCreateUser = z.strictObject({
  ...profile,
  email: line(254).check(z.toLowerCase(), z.email()),
  password: z.string().check(z.minLength(8), z.maxLength(128)),
})
const status = {
  disabled: z.boolean(),
  disabledUntil: z.optional(z.nullable(z.iso.datetime())),
  reason: optionalText(500),
}
export const adminChangeUser = z.union([
  z.strictObject(profile),
  z.strictObject({ mustChangePassword: z.literal(true) }),
  z.strictObject({ role }),
  z.strictObject(status),
])
export const adminBatchStatus = z.strictObject({
  ...status,
  ids: z.array(id).check(z.minLength(1), z.maxLength(100)),
})
export const adminRevoke = z.strictObject({
  kind: z.enum(['session', 'key']),
  id: z.optional(id),
})
export const revokeSession = z.union([
  z.strictObject({ id }),
  z.strictObject({ others: z.literal(true) }),
])
