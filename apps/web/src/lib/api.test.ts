import { afterEach, expect, test, vi } from 'vitest'
import { changeLanguage, LocalizedError } from '../i18n'
import { api, client, pollSnapshot, refreshAccess, RefreshDelayed, request } from './api'

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.doUnmock('@shunhua/contracts/interfaces')
  await changeLanguage('zh-CN')
})

const offered = [{ protocolVersion: '未声明', protocolBinding: 'JSONRPC' }]

function preview(interfaces: unknown) {
  const body = { code: 'UNSUPPORTED_INTERFACES', offered: interfaces, message: 'internal' }
  vi.stubGlobal('fetch', async () => Response.json(body, { status: 400 }))
  return request('agents/preview', 'POST')
}

test('接口不兼容的提示保留已校验的版本，随语言切换重新格式化', async () => {
  const error = await preview(offered).catch((cause: unknown) => cause)
  expect(error).toBeInstanceOf(LocalizedError)
  expect(error).toHaveProperty('message', expect.stringContaining('未声明 JSONRPC'))
  await changeLanguage('en')
  expect(error).toHaveProperty('message', expect.stringContaining('Unspecified JSONRPC'))
})

test('接口声明格式有误时使用通用提示', async () => {
  await expect(preview([{ protocolVersion: 1 }])).rejects.toThrow('请求失败，请稍后重试')
})

test('接口校验模块加载失败时隐藏加载异常与原始报错', async () => {
  const load = vi.fn(() => {
    throw new Error('chunk unavailable')
  })
  vi.doMock('@shunhua/contracts/interfaces', load)
  await expect(preview(offered)).rejects.toThrow('请求失败，请稍后重试')
  expect(load).toHaveBeenCalledOnce()
})

test('只在已成功读取的查询中保留快照，重连时权限变化立即清空', async () => {
  const path = 'spaces/lab/agents/reader'
  const queryKey = ['agent', path]
  const read = () => client.fetchQuery({ queryKey, queryFn: pollSnapshot(() => api(path)) })
  const unavailable = async () => Response.json({}, { status: 503 })
  vi.stubGlobal('fetch', unavailable)
  try {
    await expect(read()).rejects.not.toBeInstanceOf(RefreshDelayed)
    vi.stubGlobal('fetch', async () => Response.json({ canInvoke: true }))
    await read()
    vi.stubGlobal('fetch', unavailable)
    await expect(read()).rejects.toBeInstanceOf(RefreshDelayed)
    await expect(read()).rejects.toBeInstanceOf(RefreshDelayed)
    refreshAccess('viewer', 'lab')
    expect(client.getQueryData(queryKey)).toBeUndefined()
    await expect(read()).rejects.not.toBeInstanceOf(RefreshDelayed)
  } finally {
    client.removeQueries({ queryKey })
  }
})
