import { randomBytes } from 'node:crypto'
import { parseTraceParent } from '@opentelemetry/core'
import { TraceFlags } from '@opentelemetry/api'

// Trace 是外部可控的相关性提示。授权与委托链只使用网关核验的身份和关联标记。
export function traceContext(value?: string) {
  const incoming = value && !value.includes(',') ? parseTraceParent(value) : null
  const traceId = incoming?.traceId ?? randomBytes(16).toString('hex')
  const spanId = randomBytes(8).toString('hex')
  const sampled = (incoming?.traceFlags ?? 0) & TraceFlags.SAMPLED
  return {
    fields: { traceId, spanId, parentSpanId: incoming?.spanId },
    traceparent: `00-${traceId}-${spanId}-0${sampled}`,
  }
}
