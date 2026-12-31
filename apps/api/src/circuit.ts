import { circuitBreaker, CircuitState, ConsecutiveBreaker, handleType } from 'cockatiel'
import { codes, RpcError } from '@shunhua/a2a'
import type { Failure } from '@shunhua/contracts'
import { GatewayError } from './diagnostics.js'

const outages = new Set<Failure>([
  'DNS',
  'CONNECTION',
  'TLS',
  'CONNECT_TIMEOUT',
  'FIRST_FRAME_TIMEOUT',
  'IDLE_TIMEOUT',
  'TIMEOUT',
])

export class TargetCircuit {
  private openedAt = 0
  private readonly policy = circuitBreaker(
    handleType(GatewayError, (e) => outages.has(e.failure)),
    {
      breaker: new ConsecutiveBreaker(3),
      // 只有明确成功的 RPC 健康检查可以试闭合。业务调用不承担探测。
      halfOpenAfter: 0,
    },
  )

  constructor(readonly revision: number) {
    this.policy.onBreak(() => {
      this.openedAt = Date.now()
    })
  }

  get blocked() {
    return this.policy.state !== CircuitState.Closed
  }

  probeDue(now: number) {
    return this.blocked && now - this.openedAt >= 10000
  }

  async recover() {
    if (this.policy.state === CircuitState.Open) await this.policy.execute(() => undefined)
  }

  async run(method: string, relay: () => Promise<void>) {
    if (method === 'GetTask' || method === 'CancelTask') return relay()
    if (this.blocked) throw new GatewayError('CIRCUIT_OPEN', codes.INTERNAL_ERROR)
    const rejection = await this.policy.execute(async () => {
      try {
        await relay()
      } catch (error) {
        // 有效的业务拒绝也证明接口可达，应重置连续网络故障计数。
        if (
          error instanceof RpcError &&
          !(error instanceof GatewayError && outages.has(error.failure))
        )
          return error
        throw error
      }
    })
    if (rejection) throw rejection
  }
}

// 只在本 Server 上按服务与同步版本隔离。旧请求的异步结果不能改变新配置的熔断状态。
const circuits = new Map<string, TargetCircuit>()
export function targetCircuit(id: string, syncedAt: Date) {
  const revision = syncedAt.getTime()
  const current = circuits.get(id)
  if (current?.revision === revision) return current
  const circuit = new TargetCircuit(revision)
  if (!current || current.revision < revision) circuits.set(id, circuit)
  return circuit
}

export function circuitForProbe(id: string, syncedAt: Date | null) {
  const current = circuits.get(id)
  if (current?.revision === syncedAt?.getTime() && current?.blocked) return current
}

export function clearCircuit(id: string) {
  circuits.delete(id)
}

export function pruneCircuits(active: Set<string>) {
  for (const key of circuits.keys()) if (!active.has(key)) circuits.delete(key)
}
