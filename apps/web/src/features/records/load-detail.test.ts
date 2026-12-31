import { afterEach, expect, it, vi } from 'vitest'
import { loadDetail } from './load-detail'

afterEach(() => {
  vi.unstubAllGlobals()
})

const signal = new AbortController().signal
const path = 'spaces/lab/invocations/one'
const page = (sequence: number, moreEvents = false) =>
  Response.json({
    status: 'RUNNING',
    bodyState: 'available',
    events: [{ sequence, payload: { text: '正文' } }],
    moreEvents,
  })

it('刷新从已读帧续取，跨页后保留最新元数据且不改写旧缓存', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page(1))
    .mockResolvedValueOnce(page(2, true))
    .mockResolvedValueOnce(page(3))
    .mockResolvedValueOnce(Response.json({ bodyState: 'available', status: 'OK', events: [] }))
  vi.stubGlobal('fetch', fetch)
  const before = await loadDetail(path, undefined, signal)
  const next = await loadDetail(path, before, signal)
  const end = await loadDetail(path, next, signal)
  expect(before.events).toHaveLength(1)
  expect(end.events.map((event) => event.sequence)).toEqual([1, 2, 3])
  expect(end.status).toBe('OK')
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(
    ['', '?after=1', '?after=2', '?after=3'].map((suffix) => '/api/' + path + suffix),
  )
})

it.each(['restricted', 'expired', 'metadata'])(
  '续读时正文变为 %s 则丢弃前序帧',
  async (bodyState) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(page(1))
        .mockResolvedValueOnce(page(2, true))
        .mockResolvedValueOnce(Response.json({ bodyState, events: [] })),
    )
    const before = await loadDetail(path, undefined, signal)
    expect(await loadDetail(path, before, signal)).toEqual({ bodyState, events: [] })
  },
)
