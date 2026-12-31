import { Logger } from '@nestjs/common'
import { expect, it, onTestFinished, vi } from 'vitest'
import { targetCircuit } from './circuit.js'
import type { Database } from './database.js'
import { GatewayError } from './diagnostics.js'
import { health, ServiceChecks, serviceHealth } from './service-health.js'
import * as tunnels from './tunnels.js'

it('实际调用告警在 15 分钟后解除，历史结果仍然可见', () => {
  const probe = { checkedAt: new Date(), cardCheck: 'OK', rpcCheck: 'OK', disabled: false }
  const failure = {
    targetId: 'a',
    finishedAt: new Date(Date.now() - 60000),
    failure: 'PROTOCOL' as const,
  }
  expect(health(probe, failure).status).toBe('异常')
  expect(health(probe, { ...failure, failure: null }).status).toBe('正常')
  const old = { ...failure, finishedAt: new Date(Date.now() - 15 * 60000) }
  expect(health(probe, old)).toMatchObject({
    status: '正常',
    lastCall: { failure: 'PROTOCOL', at: old.finishedAt.toISOString() },
  })
  expect(health({ ...probe, checkedAt: null }, old).status).toBe('未知')
  expect(health({ ...probe, rpcCheck: 'TIMEOUT' }, old).status).toBe('离线')
  expect(health({ ...probe, disabled: true }, failure).status).toBe('已停用')
})

// 固定目录顺序，离线 Connector 的探测只走进程内隧道查找。
function polling(count: number, failFirst = false) {
  vi.useFakeTimers()
  const targets = Array.from({ length: count }, (_, i) => ({
    id: String(i),
    syncedAt: new Date(),
    connectorHash: 'offline',
  }))
  const batches: string[][] = []
  const findMany = async ({ where }: { where: { id?: { in: string[] } } }) => {
    if (!where.id) return targets
    const ids = where.id.in
    batches.push(ids)
    if (failFirst && batches.length === 1) throw new Error('读取卡片失败')
    return targets.filter((target) => ids.includes(target.id))
  }
  const checks = new ServiceChecks({ agent: { findMany } } as unknown as Database)
  onTestFinished(() => {
    checks.onModuleDestroy()
    for (const target of targets) checks.clear(target.id)
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
  return { targets, batches, checks }
}

it('巡检一轮超过样本有效期时，目录末尾的服务仍会轮到', async () => {
  const { checks, batches, targets } = polling(200)
  const first = { ...targets[0], disabled: false }
  vi.spyOn(tunnels, 'connectedSince').mockReturnValue(first.syncedAt)
  checks.onModuleInit()
  await vi.advanceTimersByTimeAsync(500)
  expect(serviceHealth(first).rpc).toBe('CONNECTION')
  await vi.advanceTimersByTimeAsync(190000)
  expect(batches).toHaveLength(20)
  expect(batches.every((batch) => batch.length === 10)).toBe(true)
  expect(new Set(batches.flat()).size).toBe(200)
  expect(serviceHealth(first)).toMatchObject({
    status: '未知',
    checkedAt: first.syncedAt.toISOString(),
  })
})

it('服务移出目录再加入后可以立即巡检', async () => {
  const { checks, batches, targets } = polling(1)
  checks.onModuleInit()
  await vi.advanceTimersByTimeAsync(500)
  const first = targets.pop()!
  await vi.advanceTimersByTimeAsync(10000)
  targets.push(first)
  await vi.advanceTimersByTimeAsync(10000)
  expect(batches).toEqual([[first.id], [first.id]])
})

it('读取失败的批次排在其他未巡检的目标之后重试', async () => {
  const { checks, batches } = polling(20, true)
  vi.spyOn(Logger, 'warn').mockImplementation(() => {})
  checks.onModuleInit()
  await vi.advanceTimersByTimeAsync(21000)
  expect(new Set(batches.slice(0, 2).flat()).size).toBe(20)
  expect(batches[2]).toEqual(batches[0])
})

it('目录首次巡检时优先给熔断服务留出恢复机会', async () => {
  const { checks, batches, targets } = polling(20)
  const { id, syncedAt } = targets[19]
  const circuit = targetCircuit(id, syncedAt)
  for (let i = 0; i < 3; i++)
    await expect(
      circuit.run('SendMessage', async () => {
        throw new GatewayError('CONNECTION')
      }),
    ).rejects.toMatchObject({ failure: 'CONNECTION' })
  await vi.advanceTimersByTimeAsync(10000)
  checks.onModuleInit()
  await vi.advanceTimersByTimeAsync(500)
  expect(batches[0]).toHaveLength(10)
  expect(batches[0]).toContain(id)
})
