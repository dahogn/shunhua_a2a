import { afterEach, expect, it, vi } from 'vitest'
import { Deadline, Traffic } from './traffic.js'

afterEach(() => vi.useRealTimers())

it('调用方和目标独立限速，超额拒绝回收并发，控制操作保留额度', async () => {
  vi.useFakeTimers()
  const traffic = new Traffic({ caller: 1, target: 2, callerRate: 1, targetRate: 2 })
  const invoke = async (caller: string, targetId = 'B', method = 'SendMessage') => {
    const release = await traffic.acquire({ caller, targetId }, method)
    release()
  }
  await invoke('A')
  const limited = { failure: 'RATE_LIMIT' }
  await expect(invoke('A', 'B', 'SubscribeToTask')).rejects.toMatchObject(limited)
  await invoke('C')
  await expect(invoke('D')).rejects.toMatchObject(limited)
  await invoke('A', 'B', 'GetTask')
  await invoke('A', 'B', 'CancelTask')
  await invoke('A', 'F')
  vi.advanceTimersByTime(1000)
  await invoke('A')
  await invoke('D')
})

it('连接、首帧和帧间空闲分别计时，处理已有帧只计总时限', () => {
  vi.useFakeTimers()
  const begin = () =>
    new Deadline(new AbortController().signal, { connect: 50, first: 80, idle: 30, total: 250 })
  const timeout = begin()
  timeout.connecting()
  vi.advanceTimersByTime(50)
  expect(timeout.failure).toBe('CONNECT_TIMEOUT')
  expect(timeout.signal.aborted).toBe(true)
  timeout.close()
  const stream = begin()
  stream.connecting()
  vi.advanceTimersByTime(40)
  stream.connected()
  vi.advanceTimersByTime(70)
  stream.received()
  vi.advanceTimersByTime(100)
  expect(stream.signal.aborted).toBe(false)
  stream.waiting()
  vi.advanceTimersByTime(20)
  stream.received()
  stream.waiting()
  vi.advanceTimersByTime(20)
  expect(stream.failure).toBe('TIMEOUT')
  stream.close()
  expect(vi.getTimerCount()).toBe(0)
})
