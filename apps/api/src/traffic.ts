import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible'
import { codes } from '@shunhua/a2a'
import { GatewayError } from './diagnostics.js'

function setting(name: string, fallback: number, min = 1) {
  const key = 'GATEWAY_' + name
  const raw = process.env[key]
  if (!raw) return fallback
  if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > 2_147_483_647)
    throw new Error(key + ' 必须是 ' + min + ' 至 2147483647 的整数')
  return Number(raw)
}

export const connectionIdleMs = setting('CONNECTION_IDLE_MS', 15000, 0)
export const chainLimits = {
  depth: setting('CHAIN_MAX_DEPTH', 8),
  calls: setting('CHAIN_MAX_CALLS', 64),
}
export const timeouts = {
  connect: setting('CONNECT_TIMEOUT_MS', 8000),
  first: setting('FIRST_FRAME_TIMEOUT_MS', 60000),
  idle: setting('IDLE_TIMEOUT_MS', 60000),
  total: setting('TOTAL_TIMEOUT_MS', 300000),
}

type Timeout = 'CONNECT_TIMEOUT' | 'FIRST_FRAME_TIMEOUT' | 'IDLE_TIMEOUT' | 'TIMEOUT'

// 连接包含 DNS 与 TLS。只有等待下一个 A2A 事件时计算空闲，落库和下游背压只占总时限。
export class Deadline {
  private readonly abort = new AbortController()
  private readonly total: NodeJS.Timeout
  private phase?: NodeJS.Timeout
  readonly signal: AbortSignal
  failure?: Timeout
  forwardedAt?: Date
  firstResponseAt?: Date

  constructor(
    disconnected: AbortSignal,
    private limits = timeouts,
  ) {
    this.signal = AbortSignal.any([disconnected, this.abort.signal])
    this.total = setTimeout(() => this.expire('TIMEOUT'), limits.total).unref()
  }

  private expire(failure: Timeout) {
    if (this.signal.aborted) return
    this.failure = failure
    this.abort.abort(new DOMException(failure, 'TimeoutError'))
  }

  private wait(failure: Timeout, delay: number) {
    clearTimeout(this.phase)
    this.signal.throwIfAborted()
    this.phase = setTimeout(() => this.expire(failure), delay).unref()
  }

  connecting() {
    this.wait('CONNECT_TIMEOUT', this.limits.connect)
  }
  connected = () => {
    if (this.signal.aborted) return
    // 已建立连接并开始投递。是否执行仍需核对上游，分页取首次时间。
    this.forwardedAt ??= new Date()
    this.wait('FIRST_FRAME_TIMEOUT', this.limits.first)
  }
  waiting() {
    this.wait('IDLE_TIMEOUT', this.limits.idle)
  }
  received() {
    this.firstResponseAt ??= new Date()
    clearTimeout(this.phase)
  }

  close() {
    clearTimeout(this.phase)
    clearTimeout(this.total)
  }
}

type Route = { targetId: string; caller: string }

// 单个 Server 内按实际身份计数。目标 ID 在平台内唯一，轮换密钥和切换绑定共用额度。
export class Traffic {
  private active = new Map<string, number>()
  private readonly callerRate: RateLimiterMemory
  private readonly targetRate: RateLimiterMemory

  constructor(
    private limits: { caller: number; target: number; callerRate: number; targetRate: number },
  ) {
    this.callerRate = new RateLimiterMemory({ points: limits.callerRate, duration: 1 })
    this.targetRate = new RateLimiterMemory({ points: limits.targetRate, duration: 1 })
  }

  async acquire({ caller, targetId }: Route, method: string) {
    const lane = method === 'GetTask' || method === 'CancelTask' ? method : 'business'
    const target = lane + '/' + targetId
    const pair = target + '/' + caller
    const count = (key: string) => this.active.get(key) ?? 0
    if (count(pair) >= this.limits.caller || count(target) >= this.limits.target)
      throw new GatewayError('CONCURRENCY_LIMIT', codes.INTERNAL_ERROR)

    // 两级占位之间没有 await，超出任一限制直接返回，不排队或重发请求。
    for (const key of [pair, target]) this.active.set(key, count(key) + 1)
    const release = () => {
      for (const key of [pair, target]) {
        if (count(key) === 1) this.active.delete(key)
        else this.active.set(key, count(key) - 1)
      }
    }
    try {
      // 单个调用方的超额请求不消耗其他调用方共享的目标额度。
      await this.callerRate.consume(pair)
      await this.targetRate.consume(target)
      return release
    } catch (error) {
      release()
      if (error instanceof RateLimiterRes)
        throw new GatewayError('RATE_LIMIT', codes.INTERNAL_ERROR)
      throw error
    }
  }
}

export const traffic = new Traffic({
  caller: setting('CALLER_CONCURRENCY', 8),
  target: setting('TARGET_CONCURRENCY', 32),
  callerRate: setting('CALLER_RPS', 32),
  targetRate: setting('TARGET_RPS', 128),
})
