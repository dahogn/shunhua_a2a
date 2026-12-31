import { expect, it, vi } from 'vitest'
import { codes } from '@shunhua/a2a'
import type { Database } from './database.js'
import { Tasks } from './tasks.js'

const scope = { spaceId: 'space', caller: 'user:me', targetId: 'server' }
const first = { size: 1, offset: 0 }
const task = (id: string, contextId = 'chat') => ({ id, contextId })

function fixture(...owned: ReturnType<typeof task>[]) {
  type Filter = { contextId?: string }
  const matches = (where: Filter) => {
    expect(where).toMatchObject({ ...scope, kind: 'task' })
    return owned.filter((row) => !where.contextId || row.contextId === where.contextId)
  }
  const count = vi.fn(async ({ where }: { where: Filter }) => matches(where).length)
  const findMany = vi.fn(async ({ where }: { where: Filter & { remoteId: { in: string[] } } }) =>
    matches(where)
      .filter((row) => where.remoteId.in.includes(row.id))
      .map(({ id, contextId }) => ({ remoteId: id, contextId })),
  )
  const gatewayBinding = { findMany, count, findFirst: async () => ({}) }
  const tasks = new Tasks({ gatewayBinding } as unknown as Database, scope)
  return { tasks, owned, count, findMany }
}

// 101 页共享任务。每页 100 个，只有首个任务可能属于调用方。
async function shared(token: string) {
  const index = Number(token)
  return {
    tasks: Array.from({ length: 100 }, (_, i) => task(String(100 * index + i))),
    nextPageToken: index < 100 ? String(index + 1) : '',
  }
}

it('即使上游有 101 页，命中所有绑定后也立即返回，无绑定仍转发首个请求', async () => {
  for (const owned of [[], [task('0')]]) {
    const { tasks, findMany } = fixture(...owned)
    const read = vi.fn(shared)
    await expect(tasks.list(first, read)).resolves.toEqual({
      tasks: owned,
      totalSize: owned.length,
      pageSize: 1,
      nextPageToken: '',
    })
    expect(read).toHaveBeenCalledExactlyOnceWith('')
    expect(findMany).toHaveBeenCalledTimes(1)
  }
})

it('单页保持一次归属查询，无绑定也传递上游错误', async () => {
  const { tasks, count } = fixture()
  const read = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ tasks: [] })
  await expect(tasks.list(first, read)).rejects.toThrow('offline')
  await expect(tasks.list(first, read)).resolves.toMatchObject({ totalSize: 0 })
  expect(count).not.toHaveBeenCalled()
})

it('按授权的上下文和去重后的顺序分页，过滤其他上下文、错误归属和重复行', async () => {
  const { tasks, count } = fixture(task('a'), task('b'), task('c'), task('d', 'other'))
  await tasks.authorize({ stream: false, params: {}, contextId: 'chat', list: first })
  const read = vi
    .fn()
    .mockResolvedValueOnce({
      tasks: [task('d', 'other'), task('a'), task('b', 'wrong'), task('a')],
      nextPageToken: 'second',
    })
    .mockResolvedValueOnce({
      tasks: [task('a'), task('b'), task('c')],
      nextPageToken: 'third',
    })
  await expect(tasks.list({ size: 1, offset: 1 }, read)).resolves.toEqual({
    tasks: [task('b')],
    totalSize: 3,
    pageSize: 1,
    nextPageToken: '2',
  })
  expect(read.mock.calls).toEqual([[''], ['second']])
  expect(count).toHaveBeenLastCalledWith({ where: { ...scope, kind: 'task', contextId: 'chat' } })
})

it('翻页间并发新增归属时重新核对上限，上游筛选掉的绑定不计入总数', async () => {
  const { tasks, owned } = fixture(task('a'), task('b'))
  const read = vi.fn(async (token: string) => {
    if (token === '') return { tasks: [task('a')], nextPageToken: 'second' }
    if (token === 'second') {
      owned.push(task('c'), task('filtered'))
      return { tasks: [task('b')], nextPageToken: 'third' }
    }
    return { tasks: [task('c')] }
  })
  await expect(tasks.list(first, read)).resolves.toMatchObject({
    tasks: [task('a')],
    totalSize: 3,
    nextPageToken: '1',
  })
  expect(read).toHaveBeenCalledTimes(3)
})

it('无法确认完整结果时拒绝超出预算、循环游标或超大分页', async () => {
  const { tasks } = fixture(task('absent'))
  const error = { code: codes.INVALID_AGENT_RESPONSE }
  const read = vi.fn(shared)
  await expect(tasks.list(first, read)).rejects.toMatchObject(error)
  expect(read).toHaveBeenCalledTimes(100)
  const cycle = vi.fn(async () => ({ tasks: [], nextPageToken: 'loop' }))
  await expect(tasks.list(first, cycle)).rejects.toMatchObject(error)
  expect(cycle).toHaveBeenCalledTimes(2)
  const large = async () => ({ tasks: Array.from({ length: 101 }, () => task('a')) })
  await expect(tasks.list(first, large)).rejects.toMatchObject(error)
})
