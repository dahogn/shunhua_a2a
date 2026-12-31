import { expect, it } from 'vitest'
import { traceContext } from '../src/trace.js'

const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
const parent = '00f067aa0ba902b7'
const valid = `00-${traceId}-${parent}-01`

it('无效或歧义的父标识只触发新追踪', () => {
  for (const value of [
    valid.toUpperCase(),
    valid.replace(/^00/, 'ff'),
    valid.replace(traceId, '0'.repeat(32)),
    valid.replace(parent, '0'.repeat(16)),
    valid + '-extra',
    valid.replace(/^00/, '01') + '-extra,' + valid,
  ]) {
    const { fields, traceparent } = traceContext(value)
    expect(fields.traceId).not.toBe(traceId)
    expect(fields.parentSpanId).toBeUndefined()
    expect(traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-00$/)
  }
})

it('仅接续合法 trace 和采样位，每次操作拥有不同 span', () => {
  const first = traceContext(valid.replace(/01$/, 'ff'))
  const next = traceContext(first.traceparent)
  expect(first.traceparent).toBe(`00-${traceId}-${first.fields.spanId}-01`)
  expect(first.fields.parentSpanId).toBe(parent)
  expect(next.fields.parentSpanId).toBe(first.fields.spanId)
  expect(next.fields.spanId).not.toBe(first.fields.spanId)
})
