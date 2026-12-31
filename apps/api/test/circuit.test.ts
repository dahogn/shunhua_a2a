import { expect, it, vi } from 'vitest'
import { circuitForProbe, clearCircuit, targetCircuit, TargetCircuit } from '../src/circuit.js'
import { GatewayError } from '../src/diagnostics.js'
import type { Failure } from '@shunhua/contracts'

const send = 'SendMessage'
const fail = async (circuit: TargetCircuit, failure: Failure) => {
  const error = new GatewayError(failure)
  await expect(circuit.run(send, () => Promise.reject(error))).rejects.toBe(error)
}

it('上游业务拒绝打断连续故障，熔断前开始的调用成功也不能替代恢复探测', async () => {
  const circuit = new TargetCircuit(1)
  const pending = Promise.withResolvers<void>()
  const inFlight = circuit.run(send, () => pending.promise)
  await fail(circuit, 'CONNECTION')
  await fail(circuit, 'DNS')
  await fail(circuit, 'REQUEST')
  await fail(circuit, 'FIRST_FRAME_TIMEOUT')
  await fail(circuit, 'IDLE_TIMEOUT')
  expect(circuit.blocked).toBe(false)
  await fail(circuit, 'CONNECT_TIMEOUT')
  pending.resolve()
  await inFlight
  const relay = vi.fn(async () => {})
  await expect(circuit.run(send, relay)).rejects.toMatchObject({ failure: 'CIRCUIT_OPEN' })
  expect(relay).not.toHaveBeenCalled()
  expect(circuit.probeDue(Date.now())).toBe(false)
  expect(circuit.probeDue(Date.now() + 10000)).toBe(true)
  await circuit.recover()
  await circuit.run(send, relay)
  expect(relay).toHaveBeenCalledOnce()
})

it('同步后重新允许调用，旧探测结果与过期请求均不能操作当前版本', async () => {
  const id = 'circuit-test'
  const date = new Date(1)
  const old = targetCircuit(id, date)
  for (let i = 0; i < 3; i++) await fail(old, 'TLS')
  const probe = circuitForProbe(id, date)
  expect(probe).toBe(old)
  const current = targetCircuit(id, new Date(2))
  expect(current.blocked).toBe(false)
  for (let i = 0; i < 3; i++) await fail(current, 'CONNECTION')
  await probe!.recover()
  expect(circuitForProbe(id, date)).toBeUndefined()
  expect(targetCircuit(id, date)).not.toBe(current)
  expect(circuitForProbe(id, new Date(2))).toBe(current)
  clearCircuit(id)
})
