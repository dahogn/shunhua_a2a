import { z } from 'zod/mini'
import type { Card, CardPreview, InputForm } from '@shunhua/a2a'
export type { InputForm, InputSchema } from '@shunhua/a2a'
import type { Failure, ServiceHealth } from './diagnostics.js'
import { invocationStatuses } from './messages.js'
export * from './diagnostics.js'
export * from './interfaces.js'
export * from './messages.js'
export * from './admin.js'
export * from './mail.js'

export const healthSchema = z.object({
  database: z.enum(['connected', 'unavailable']),
})
export type Health = z.infer<typeof healthSchema>

// 包含文件的 Base64 编码和 JSON-RPC 信封。
export const rpcBodyLimit = 8 * 1024 * 1024

export const terminalTaskStates: ReadonlySet<string> = new Set([
  'TASK_STATE_COMPLETED',
  'TASK_STATE_CANCELED',
  'TASK_STATE_FAILED',
  'TASK_STATE_REJECTED',
])

export const spaceName = z.strictObject({
  name: z.string().check(z.trim(), z.minLength(1), z.maxLength(64), z.regex(/^[^\0\r\n]+$/)),
})
const spaceDescription = z.string().check(z.trim(), z.maxLength(160), z.regex(/^[^\0]*$/))
export const createSpace = z.extend(spaceName, {
  listed: z.optional(z.boolean()),
  description: z.optional(spaceDescription),
})
export const spaceListing = z.strictObject({
  listed: z.boolean(),
  description: spaceDescription,
  listingRevision: z.number().check(z.int(), z.nonnegative(), z.lte(2147483647)),
})
export const joinSpace = z.strictObject({
  note: z.optional(z.string().check(z.trim(), z.maxLength(200), z.regex(/^[^\0]*$/))),
})
export const inviteMember = z.strictObject({
  email: z.string().check(z.trim(), z.toLowerCase(), z.email()),
})
export const changeRole = z.strictObject({ role: z.enum(['ADMIN', 'MEMBER']) })
export const changeStatus = z.strictObject({ disabled: z.boolean() })
const accessRule = z.strictObject({
  caller: z.string().check(z.maxLength(128), z.regex(/^(?:\*|(?:agent|user):[\w-]+)$/)),
  discover: z.boolean(),
  invoke: z.boolean(),
  observe: z.boolean(),
  readBody: z.boolean(),
})
export const changeAccess = z.strictObject({
  revision: z.number().check(z.int(), z.nonnegative()),
  rules: z.array(accessRule).check(z.minLength(1)),
})
export type AccessRule = z.infer<typeof accessRule>
export type AccessSettings = z.infer<typeof changeAccess> & {
  subjects: { caller: string; name: string }[]
}
const recipient = z.string().check(z.minLength(1), z.maxLength(2048))
const printable = z
  .string()
  .check(z.minLength(1), z.maxLength(8192), z.regex(/^[^\p{Cc}\p{Cs}]+$/u))
const bearer = z
  .string()
  .check(z.maxLength(8192), z.regex(/^(?!shu_(?:agent|user)_|sh[cptl]_)[A-Za-z0-9._~+/-]+=*$/))
const pem = z.string().check(z.minLength(1), z.maxLength(32768))
export const upstreamFactor = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('bearer'), token: bearer }),
  z.strictObject({
    type: z.literal('basic'),
    username: printable.check(z.regex(/^[^:]+$/)),
    password: printable,
  }),
  z.strictObject({
    type: z.literal('apiKey'),
    location: z.enum(['header', 'query', 'cookie']),
    name: z.string().check(z.regex(/^[A-Za-z0-9][A-Za-z0-9._~-]{0,126}$/)),
    value: printable,
  }),
  z.strictObject({
    type: z.literal('oauth2'),
    tokenUrl: recipient,
    clientId: printable,
    clientSecret: printable,
    clientAuth: z.optional(z.enum(['basic', 'post'])),
    scopes: z
      .array(z.string().check(z.maxLength(256), z.regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/)))
      .check(z.maxLength(100)),
  }),
  z.strictObject({ type: z.literal('mtls'), cert: pem, key: pem, ca: z.optional(pem) }),
])
export type UpstreamFactor = z.infer<typeof upstreamFactor>
const factors = z.array(upstreamFactor).check(z.maxLength(8))
export const configuredAuth = z.strictObject({
  mode: z.literal('configured'),
  factors,
  url: z.optional(recipient),
  cardUrl: z.optional(recipient),
  extendedUrl: z.optional(recipient),
  cardFactors: z.optional(factors),
  extendedFactors: z.optional(factors),
})
export type ConfiguredAuth = z.infer<typeof configuredAuth>
const upstreamAuth = z.union([
  configuredAuth,
  z.strictObject({ mode: z.literal('anonymous') }),
  z.strictObject({
    mode: z.literal('bearer'),
    cardUrl: z.optional(recipient),
    extendedUrl: z.optional(recipient),
    url: z.optional(recipient),
    token: bearer,
  }),
])
export const agentSource = z.strictObject({
  cardUrl: z.string().check(z.trim(), z.minLength(1), z.maxLength(2048)),
  revision: z.optional(z.string().check(z.regex(/^[a-f0-9]{64}$/))),
  upstream: z.optional(upstreamAuth),
  verify: z.optional(z.boolean()),
})
export type CardDifference = {
  field:
    | 'name'
    | 'description'
    | 'metadata'
    | 'input'
    | 'output'
    | 'streaming'
    | 'capabilities'
    | 'endpoint'
    | 'auth'
    | 'skillAdded'
    | 'skillRemoved'
    | 'skillChanged'
    | 'extensions'
    | 'version'
  skill?: string
  before?: string
  after?: string
}
export type AgentChange = {
  id: string
  targetId: string
  targetName: string
  detectedAt: string
  syncedAt: string | null
  supersededAt: string | null
  kind: 'initial' | 'changed' | 'restored'
  version: string
  previousVersion: string | null
  risky: boolean
  differences: CardDifference[]
}
export type AgentChangePage = { items: AgentChange[]; total: number }
export type ChangePreview = Pick<
  AgentChange,
  'version' | 'previousVersion' | 'risky' | 'differences'
>
export type AgentPreview = CardPreview & {
  change?: ChangePreview
  restrictedSkills?: string[]
  verified?: boolean
  revision: string
  extendedUrl: string | null
  extended: boolean
}
export const serverRegistration = z.extend(agentSource, { client: z.optional(z.boolean()) })
export type ServerRegistration = z.infer<typeof serverRegistration>
export const clientRegistration = z.strictObject({
  name: z.string().check(z.trim(), z.minLength(1), z.maxLength(64), z.regex(/^[^\0]+$/)),
  description: z.optional(z.string().check(z.trim(), z.maxLength(1024), z.regex(/^[^\0]*$/))),
})
export type Issued = { key: string }
export const keyLifetime = z.strictObject({
  ttlSeconds: z.optional(z.nullable(z.number().check(z.int(), z.gte(1), z.lte(365 * 86400)))),
})
export const keyStatuses = {
  missing: '未签发',
  active: '有效',
  paused: '已暂停',
  expired: '已到期',
  revoked: '已撤销',
} as const
export type KeyInfo = {
  keyPrefix: string | null
  keyStatus: keyof typeof keyStatuses | null
  keyExpiresAt: string | null
  keyRevokedAt: string | null
  keyCreatedAt: string | null
  keyUsedAt: string | null
}
export const operations = [
  'SendMessage',
  'SendStreamingMessage',
  'GetTask',
  'ListTasks',
  'SubscribeToTask',
  'CancelTask',
  'Invalid',
] as const
const positive = (max: number) => z.coerce.number().check(z.int(), z.gte(1), z.lte(max))
export const discoveryQuery = z.strictObject({
  q: z.optional(z.string().check(z.trim(), z.maxLength(128), z.regex(/^[^\0]*$/))),
  page: z._default(positive(10000000), 1),
  scope: z._default(z.enum(['all', 'requests']), 'all'),
})
export const invocationQuery = z.strictObject({
  page: z._default(positive(10000000), 1),
  pageSize: z._default(positive(100), 10),
  q: z.optional(z.string().check(z.trim(), z.maxLength(128), z.regex(/^[^\0]*$/))),
  traceId: z.optional(z.string().check(z.regex(/^(?!0{32})[0-9a-f]{32}$/))),
  relatedTo: z.optional(z.string().check(z.regex(/^[\w-]{1,64}$/))),
  method: z.optional(z.enum(operations)),
  status: z.optional(z.enum(Object.keys(invocationStatuses))),
  caller: z.optional(z.string().check(z.maxLength(128), z.regex(/^(user|agent):[\w-]+$/))),
  targetId: z.optional(z.string().check(z.maxLength(64), z.regex(/^[\w-]+$/))),
  from: z.optional(z.iso.datetime()),
  to: z.optional(z.iso.datetime()),
  sort: z._default(z.enum(['startedAt', 'durationMs']), 'startedAt'),
  order: z._default(z.enum(['asc', 'desc']), 'desc'),
})
export type Invocation = {
  spaceId: string
  traceId?: string | null
  spanId?: string | null
  parentSpanId?: string | null
  forwardedAt?: string | null
  firstResponseAt?: string | null
  rpcCode?: number | null
  parentInvocationId?: string | null
  finishedAt: string | null
  failure: Failure | null
  id: string
  caller: string
  callerName: string
  targetId: string
  targetName: string
  method: string
  upstreamVersion: string | null
  agentVersion?: string | null
  snapshotId?: string | null
  change?: AgentChange | null
  clientBinding: string
  upstreamBinding: string
  startedAt: string
  durationMs: number | null
  status: keyof typeof invocationStatuses
  taskState: string | null
}
export type InvocationPage = { items: (Invocation & { sameTask?: boolean })[]; total: number }
export type SpaceSummary = {
  members: number
  published: number
  services: Pick<AgentSummary, 'id' | 'name' | 'description' | 'canInvoke' | 'canReadBody'>[]
  calls: number
  errors: number
  recent: Invocation[]
}
export type EventKind = 'message' | 'status' | 'artifact' | 'file' | 'error'
export type InvocationEvent = {
  sequence: number
  occurredAt: string
  direction: 'request' | 'response'
  kinds: EventKind[]
  payload: Record<string, unknown>
}
export type BodyState = 'available' | 'restricted' | 'metadata' | 'expired'
export type CardSnapshot = {
  skills: string[]
  input: string[]
  output: string[]
  streaming: boolean
}
export const detailQuery = z.strictObject({
  after: z.optional(positive(2147483647)),
  limit: z._default(positive(100), 100),
})
export type InvocationDetail = Invocation & {
  moreEvents?: boolean
  snapshot?: CardSnapshot | null
  bodyState?: BodyState
  bodyExpiresAt?: string | null
  events: InvocationEvent[]
  childInvocations?: Pick<
    Invocation,
    'id' | 'targetName' | 'startedAt' | 'method' | 'status' | 'taskState'
  >[]
}

export type CanvasCall = Pick<
  Invocation,
  | 'id'
  | 'parentInvocationId'
  | 'caller'
  | 'callerName'
  | 'targetId'
  | 'targetName'
  | 'startedAt'
  | 'method'
  | 'status'
  | 'taskState'
> & {
  sequence: number
  clientOnly: boolean
  conversationId: string | null
  responseAt: string | null
  frameTimes?: number[] | null
  contextId: string | null
  taskId: string | null
}
export const canvasQuery = z.strictObject({
  from: z.iso.datetime(),
  to: z.optional(z.iso.datetime()),
})
export type ActivityDay = { day: string; count: number }
export type ActivityCall = Pick<
  CanvasCall,
  'startedAt' | 'responseAt' | 'caller' | 'targetId' | 'clientOnly' | 'status'
>
export type CanvasUpdate = {
  accessRevision?: number
  snapshot: boolean
  more?: boolean
  calls: CanvasCall[]
  now: number
}

export type AgentSummary = Pick<Card, 'name' | 'description' | 'version' | 'iconUrl'> & {
  canInvoke?: boolean
  canReadBody?: boolean
  client: boolean
  gatewayCardUrl?: string
  provider?: string
  defaultInputModes: string[]
  defaultOutputModes: string[]
  health: ServiceHealth | null
  id: string
  manager: string
  unassigned?: boolean
  skills: string[]
  tags: string[]
}
export type ManagedAgent = AgentSummary &
  KeyInfo & {
    connector?: 'online' | 'offline'
    authTypes?: UpstreamFactor['type'][]
    businessAuthenticated?: boolean
    tokenExpiresAt?: string
    certificateExpiresAt?: string
    lastSuccessAt?: string
    cardUrl: string | null
    credentialUrl: string | null
    cardAuthenticated: boolean
    extendedUrl: string | null
    requiresAuth: boolean
    disabled: boolean
    activeAt: string | null
    managed: boolean
    canReveal: boolean
    suspended: boolean
    syncedAt: string | null
  }
export type AgentDetail = {
  canViewChanges?: boolean
  canInvoke?: boolean
  canReadBody?: boolean
  upstreamVersion: string
  forms: InputForm[]
  health: ServiceHealth
  id: string
  manager: string
  unassigned?: boolean
  card: Card
  syncedAt: string
  gatewayCardUrl?: string
}

export type FormSettings = {
  syncedAt: string
  skills: Pick<Card['skills'][number], 'id' | 'name' | 'inputModes'>[]
  defaultInputModes: string[]
  forms: InputForm[]
}

export const editInputForm = z.strictObject({
  syncedAt: z.string(),
  skillId: z.string(),
  mediaType: z.string(),
  schema: z.nullable(z.record(z.string(), z.unknown())),
})

export function mediaType(value: string) {
  return value.split(';')[0].trim().toLowerCase()
}
export function isJson(mode: string) {
  return mode === 'application/json' || mode === 'text/json' || mode.endsWith('+json')
}
export function jsonModes(inputs: string[]) {
  const modes = inputs.map(mediaType)
  const json = modes.filter(isJson)
  if (modes.includes('*/*')) json.unshift('application/json')
  return [...new Set(json)]
}

export function formFor(
  forms: InputForm[],
  skillId: string | undefined,
  mediaType: string,
  declared: boolean,
) {
  if (declared) {
    const form = forms.find((f) => f.mediaType === mediaType && f.skillId === undefined)
    if (form) return form
  }
  return forms.find(
    (f) => skillId !== undefined && f.mediaType === mediaType && f.skillId === skillId,
  )
}

export type Profile = { id: string; email: string; name: string }
export type PlatformUser = Profile & {
  role: 'ADMIN' | 'USER'
  disabled: boolean
  mustChangePassword?: boolean
  emailVerified?: boolean
}
export type SpaceRole = 'OWNER' | 'ADMIN' | 'MEMBER'
export const retentionPolicy = z.strictObject({
  revision: z.number().check(z.int(), z.gte(0), z.lte(2147483647)),
  retentionSeconds: z.nullable(z.number().check(z.int(), z.gte(0), z.lte(3650 * 86400))),
})
export type Space = {
  id: string
  name: string
  accessRevision?: number
  retentionSeconds?: number | null
}
export type SpaceDeletionPreview = Space & { members: number; agents: number; invocations: number }
type SpacePreview = {
  id: string
  name: string
  ownerName: string | null
  agentCount: number
}
export type ListedSpace = SpacePreview & {
  description: string
  request: { id: string; rejected: boolean } | null
}
export type JoinedSpace = SpacePreview & { role: SpaceRole; listed: boolean }
export type SpaceDiscovery = {
  joined: JoinedSpace[]
  items: ListedSpace[]
  total: number
  page: number
  pageSize: number
}
export type SpaceListing = z.infer<typeof spaceListing>
type Membership = { space: Space & SpaceListing; role: SpaceRole; pendingRequests?: number }
export type Workspace = {
  user: PlatformUser
  memberships: Membership[]
  invitations: { id: string; space: Space }[]
}
export type Roster = {
  role: SpaceRole
  members: { user: Profile; role: SpaceRole }[]
  invitations: { id: string; user: Profile }[]
  joinRequests: { id: string; user: Profile; note: string; createdAt: string }[]
}
