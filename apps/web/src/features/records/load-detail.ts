import type { InvocationDetail } from '@shunhua/contracts'
import { api } from '../../lib/api'

export async function loadDetail(
  path: string,
  previous: InvocationDetail | undefined,
  signal: AbortSignal,
): Promise<InvocationDetail> {
  const events = previous?.bodyState === 'available' ? previous.events.slice() : []
  for (;;) {
    const after = events.at(-1)?.sequence
    const page = await api<InvocationDetail>(
      after ? path + '?after=' + after : path,
      'GET',
      undefined,
      { signal },
    )
    signal.throwIfAborted()
    // 每一页都重新授权。收回正文时，同时丢弃本轮和缓存中的所有前序帧。
    if (page.bodyState !== 'available') return page
    if (page.bodyExpiresAt && Date.parse(page.bodyExpiresAt) <= Date.now())
      return { ...page, bodyState: 'expired', events: [], moreEvents: false }
    events.push(...page.events)
    if (!page.moreEvents) return { ...page, events }
  }
}
