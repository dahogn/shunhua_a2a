import { Inject, Injectable, Logger, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common'
import {
  cardAddress,
  checkGrpc,
  connect,
  legacyVersion,
  parseCard,
  service,
  type Card,
} from '@shunhua/a2a'
import type { Check, Failure, ServiceHealth } from '@shunhua/contracts'
import { classify, httpFailure } from './diagnostics.js'
import { circuitForProbe, clearCircuit, pruneCircuits } from './circuit.js'
import { compareCards, fingerprint, type CardState } from './card-difference.js'
import { recordCard, storedCard } from './record-card.js'
import { ExtendedRouteChanged, loadCard, savedAccess } from './server-card.js'
import { recipient, tlsFor, authScope } from './upstream-auth.js'
import { connectedSince, tunnel } from './tunnels.js'
import { Database } from './database.js'
import { Prisma } from './generated/prisma/client.js'

export const eligible = { disabled: false, cardUrl: { not: null }, syncedAt: { not: null } }
const selection = {
  id: true,
  snapshotId: true,
  lastChangeId: true,
  restrictedSkills: true,
  card: true,
  cardUrl: true,
  connectorHash: true,
  syncedAt: true,
  cardAuthenticated: true,
  extendedUrl: true,
  upstreamCipher: true,
} as const
type Target = Prisma.AgentGetPayload<{ select: typeof selection }>

async function checkCard(target: Target): Promise<Check | CardState> {
  try {
    if (target.connectorHash) {
      const wire = await tunnel(target.id, target.syncedAt!)
      const parsed = parseCard(await wire.card(AbortSignal.timeout(8000)))
      const state = { card: parsed.card, cardUrl: target.cardUrl }
      if (compareCards(storedCard(target)!, state).differences.length) {
        wire.socket.close(1008, 'changed')
      }
      return state
    }
    const access = savedAccess(target.id, target)
    const scope = target.upstreamCipher ? authScope(target.id, target.upstreamCipher) : undefined
    const { card, preview, extendedRoute } = await loadCard(target.cardUrl!, access, scope)
    if (
      (access?.extendedUrl || access?.factors.length) &&
      preview.extendedUrl &&
      target.extendedUrl !== preview.extendedUrl
    )
      // 尚未核准新地址，只能确认路由变化，无法推断扩展技能是否被删除。
      return { ...storedCard(target)!, extendedRoute: recipient(card) }
    return {
      card,
      cardUrl: target.cardUrl,
      restrictedSkills: preview.restrictedSkills,
      extendedRoute,
    }
  } catch (error) {
    if (error instanceof ExtendedRouteChanged)
      return { ...storedCard(target)!, extendedRoute: error.route }
    return classify(error)
  }
}
async function checkRpc(target: Target): Promise<Check> {
  const signal = AbortSignal.timeout(8000)
  try {
    if (target.connectorHash) {
      await (await tunnel(target.id, target.syncedAt!)).check(false, signal)
      return 'OK'
    }
    const endpoint = service(target.card as Card)
    const auth = { tls: tlsFor(savedAccess(target.id, target)?.factors ?? []) }
    if (endpoint.protocolBinding === 'GRPC') {
      await checkGrpc(cardAddress(endpoint.url), auth)
      return 'OK'
    }
    const response = await connect(cardAddress(endpoint.url), signal, {
      probe: true,
      auth,
      legacy: legacyVersion(endpoint.protocolVersion),
    })
    response.destroy()
    const status = response.statusCode ?? 0
    // OPTIONS 受限仍能证明服务有响应，认证和协议由实际请求验证。
    if (
      [401, 403, 405, 501].includes(status) ||
      (endpoint.protocolBinding === 'HTTP+JSON' && status === 404)
    )
      return 'OK'
    if (status < 200 || status >= 300) return httpFailure(status)
    return response.headers.allow && !/\bPOST\b/i.test(response.headers.allow) ? 'HTTP' : 'OK'
  } catch (error) {
    return signal.aborted ? 'TIMEOUT' : classify(error)
  }
}

// 开发服务和 Compose 可以共用数据库，但 DNS、放行策略和连通性只对当前网关有效。
type Probe = {
  cardCheck: Check
  rpcCheck: Check
  checkedAt: Date
  revision: number
  observation?: string
}
const probes = new Map<string, Probe>()

export function serviceHealth(
  row: Pick<Target, 'id' | 'syncedAt' | 'connectorHash'> & { disabled: boolean },
  last?: Sample,
) {
  const probe = probes.get(row.id)
  const started = row.connectorHash ? connectedSince(row.id, row.syncedAt) : null
  if (row.connectorHash && !started)
    return {
      ...health({ disabled: row.disabled, cardCheck: null, rpcCheck: null, checkedAt: null }, last),
      status: row.disabled ? ('已停用' as const) : ('离线' as const),
    }
  if (started && (!probe || probe.checkedAt < started))
    return health(
      { disabled: row.disabled, cardCheck: 'OK', rpcCheck: 'OK', checkedAt: started },
      last,
    )
  return health(
    {
      disabled: row.disabled,
      ...(probe && probe.revision === row.syncedAt?.getTime()
        ? probe
        : { cardCheck: null, rpcCheck: null, checkedAt: null }),
    },
    last,
  )
}
@Injectable()
export class ServiceChecks implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout
  private running = new Map<string, Promise<void>>()
  // 健康样本会过期，巡检顺序则保留到服务移除，避免重新从目录开头排队。
  private readonly lastPoll = new Map<string, number>()
  constructor(@Inject(Database) private db: Database) {}
  onModuleInit() {
    const poll = async () => {
      try {
        const now = Date.now()
        for (const [id, probe] of probes) {
          if (now - probe.checkedAt.getTime() > 180000) probes.delete(id)
        }
        const targets = await this.db.agent.findMany({
          where: eligible,
          select: { id: true, syncedAt: true },
        })
        const active = new Set(targets.map(({ id }) => id))
        pruneCircuits(active)
        for (const id of this.lastPoll.keys()) if (!active.has(id)) this.clear(id)
        const due = targets
          .filter(({ id, syncedAt }) => {
            const sample = probes.get(id)
            const circuit = circuitForProbe(id, syncedAt)
            if (circuit)
              return circuit.probeDue(now) && (!sample || now - sample.checkedAt.getTime() >= 10000)
            return (
              !sample ||
              sample.revision !== syncedAt?.getTime() ||
              now - sample.checkedAt.getTime() >= 60000
            )
          })
          .sort((a, b) => (this.lastPoll.get(a.id) ?? 0) - (this.lastPoll.get(b.id) ?? 0))
        // 保留至少一半批次给常规巡检。熔断服务不必排在整个目录的首次巡检之后。
        const recovering = due.filter(({ id, syncedAt }) => circuitForProbe(id, syncedAt))
        const batch = new Set([...recovering.slice(0, 5), ...due.slice(0, 10)])
        const ids = [...batch].slice(0, 10).map((row) => row.id)
        if (!ids.length) return
        // 读取配置或保存探测结果失败也算一次尝试，重试不能独占下一批。
        for (const id of ids) this.lastPoll.set(id, now)
        const rows = await this.db.agent.findMany({
          where: { ...eligible, id: { in: ids } },
          select: selection,
        })
        const results = await Promise.allSettled(rows.map((row) => this.run(row)))
        const failed = results.find((result) => result.status === 'rejected')
        if (failed) throw failed.reason
      } catch {
        Logger.warn('自动检测服务状态失败，将在下轮重试')
      } finally {
        if (this.timer) this.timer = setTimeout(poll, 10000)
      }
    }
    this.timer = setTimeout(poll, 500)
  }
  onModuleDestroy() {
    clearTimeout(this.timer)
    this.timer = undefined
  }
  clear(id: string) {
    this.lastPoll.delete(id)
    probes.delete(id)
    clearCircuit(id)
  }
  async check(id: string, spaceId: string) {
    const target = await this.db.agent.findUnique({
      where: { id, ...eligible, spaceId },
      select: selection,
    })
    if (!target) return false
    await this.run(target)
    return true
  }
  private run(row: Target) {
    const key = row.id + ':' + row.syncedAt?.getTime()
    const current = this.running.get(key)
    if (current) return current
    const task = this.probe(row).finally(() => this.running.delete(key))
    this.running.set(key, task)
    return task
  }
  private async probe(row: Target) {
    // 忽略熔断前已在途的探测结果，单独取本次检查对应的服务版本。
    const circuit = circuitForProbe(row.id, row.syncedAt)
    const [reading, rpcCheck] = await Promise.all([checkCard(row), checkRpc(row)])
    let cardCheck: Check
    let observation: string | undefined
    const revision = row.syncedAt!.getTime()
    if (!reading || typeof reading === 'string') cardCheck = reading
    else {
      const changed = compareCards(storedCard(row)!, reading).differences.length > 0
      cardCheck = changed ? 'CHANGED' : 'OK'
      if (changed || !row.snapshotId || (row.lastChangeId && row.lastChangeId !== row.snapshotId)) {
        // 未确认或已经恢复的卡片可连续出现在巡检中。确认过的同一观测无需重复锁行。
        observation = [revision, row.lastChangeId, changed ? fingerprint(reading) : 'OK'].join(':')
        if (probes.get(row.id)?.observation !== observation)
          await this.db.$transaction((tx) =>
            recordCard(tx, row.id, row, { state: reading, lastChangeId: row.lastChangeId }),
          )
      }
    }
    if (circuit && rpcCheck === 'OK') await circuit.recover()
    if ((probes.get(row.id)?.revision ?? 0) > revision) return
    probes.set(row.id, {
      observation,
      cardCheck,
      rpcCheck,
      checkedAt: new Date(),
      revision,
    })
  }
}

export type Sample = {
  targetId: string
  finishedAt: Date
  failure: Failure | null
  lastSuccess?: Date | null
}
export async function lastCalls(tx: Prisma.TransactionClient, ids: string[], spaceId?: string) {
  if (!ids.length) return new Map<string, Sample>()
  const rows = await tx.$queryRaw<Sample[]>`
    SELECT a.id AS "targetId", sample."finishedAt", sample.failure,
    (SELECT ok."finishedAt" FROM "Invocation" ok WHERE ok."targetId"=a.id
       AND ok."spaceId"=a."spaceId" AND ok."startedAt">=a."syncedAt" AND ok.status='OK'
       AND ok."finishedAt" IS NOT NULL ORDER BY ok."finishedAt" DESC LIMIT 1) AS "lastSuccess"
    FROM "Agent" a
    CROSS JOIN LATERAL (
      SELECT i."finishedAt", i.failure FROM "Invocation" i
      WHERE i."targetId"=a.id AND i."finishedAt" IS NOT NULL
        AND i."startedAt" >= a."syncedAt" AND i.status IN ('OK','ERROR','FAILED')
        AND (i.failure IS NULL OR i.failure NOT IN ('REQUEST', 'RATE_LIMIT', 'CONCURRENCY_LIMIT',
          'FORBIDDEN', 'TARGET_UNAVAILABLE', 'CIRCUIT_OPEN',
          'CHAIN_CYCLE', 'CHAIN_DEPTH', 'CHAIN_BUDGET'))
        ${spaceId ? Prisma.sql`AND i."spaceId"=${spaceId}` : Prisma.empty}
      ORDER BY i."finishedAt" DESC LIMIT 1
    ) sample WHERE a.id IN (${Prisma.join(ids)})`
  return new Map(rows.map((row) => [row.targetId, row]))
}

type Observation = {
  checkedAt: Date | null
  cardCheck: string | null
  rpcCheck: string | null
  disabled: boolean
}
export function health(row: Observation, last?: Sample): ServiceHealth {
  const { checkedAt, disabled } = row
  const recent = checkedAt && Date.now() - checkedAt.getTime() < 180000
  // 可达性探测不能验证业务协议。短期保留实际调用告警，历史结果始终可查。
  const fresh = last && Date.now() - last.finishedAt.getTime() < 15 * 60_000
  const newer = fresh && (!checkedAt || last.finishedAt > checkedAt)
  const failure = fresh ? last.failure : null
  const offline = ['DNS', 'CONNECTION', 'CONNECT_TIMEOUT', 'TIMEOUT']
  function status(): ServiceHealth['status'] {
    if (disabled) return '已停用'
    if (newer && failure && offline.includes(failure)) return '离线'
    if (!newer && recent && row.rpcCheck && offline.includes(row.rpcCheck)) return '离线'
    if (failure && ['PROTOCOL', 'AUTH', 'UPSTREAM_DENIED', 'TOKEN', 'UPSTREAM'].includes(failure))
      return '异常'
    if (newer && failure && failure !== 'TASK') return '异常'
    if (!recent) return '未知'
    if (row.cardCheck !== 'OK' || (!newer && row.rpcCheck !== 'OK')) return '异常'
    return '正常'
  }
  return {
    status: status(),
    checkedAt: checkedAt?.toISOString() ?? null,
    card: row.cardCheck as Check,
    rpc: row.rpcCheck as Check,
    lastCall: last ? { at: last.finishedAt.toISOString(), failure: last.failure } : null,
  }
}
