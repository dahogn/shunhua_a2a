import type { Workspace } from '@shunhua/contracts'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { clearMissingPin, saveWorkspacePreference, workspaceStart } from './workspace-preferences'

const memberships: Workspace['memberships'] = ['a', 'b', 'c'].map((id) => ({
  role: 'MEMBER',
  space: { id, name: '同名空间', listed: true, description: '', listingRevision: 0 },
}))

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

test('按账号记住上次访问的空间和默认页面，指定空间优先', () => {
  saveWorkspacePreference('one', 'space', 'b')
  saveWorkspacePreference('one', 'last', 'c')
  saveWorkspacePreference('one', 'page', '调用记录')
  expect(workspaceStart('one', memberships)).toMatchObject({ spaceId: 'b', page: '调用记录' })
  expect(workspaceStart('two', memberships)).toMatchObject({ spaceId: 'a', page: '空间概览' })

  saveWorkspacePreference('one', 'space', '')
  expect(workspaceStart('one', memberships).spaceId).toBe('c')
})

test('空间失效后回退到上次访问或首个可用空间，重新加入时不恢复固定', () => {
  saveWorkspacePreference('one', 'space', 'b')
  saveWorkspacePreference('one', 'last', 'c')
  saveWorkspacePreference('one', 'page', '调用拓扑')
  const remaining = [memberships[0], memberships[2]]
  expect(workspaceStart('one', remaining)).toMatchObject({ spaceId: 'c', page: '调用拓扑' })
  clearMissingPin('one', remaining, ['a', 'b', 'c'])
  expect(workspaceStart('one', memberships).spaceId).toBe('c')
  expect(workspaceStart('one', [memberships[0]]).spaceId).toBe('a')
  expect(workspaceStart('one', [])).toMatchObject({ spaceId: undefined, page: '空间概览' })
})

test('清理失效的默认空间时保留其他标签页新加入后选定的空间', () => {
  saveWorkspacePreference('one', 'space', 'b')
  const known = workspaceStart('one', [memberships[0]]).pinned
  saveWorkspacePreference('one', 'space', 'c')
  clearMissingPin('one', [memberships[0]], [known])
  expect(workspaceStart('one', memberships).spaceId).toBe('c')
})

test('启动仅接受空间成员身份和四个工作页面', () => {
  saveWorkspacePreference('one', 'space', 'admin')
  saveWorkspacePreference('one', 'last', '../private')
  expect(workspaceStart('one', memberships).spaceId).toBe('a')
  for (const page of ['空间概览', '智能体', '调用拓扑', '调用记录']) {
    saveWorkspacePreference('one', 'page', page)
    expect(workspaceStart('one', memberships).page).toBe(page)
  }
  for (const page of ['开发者设置', '用户管理', 'unknown']) {
    saveWorkspacePreference('one', 'page', page)
    expect(workspaceStart('one', memberships).page).toBe('空间概览')
  }
})

test('本地存储不可用时仍能进入工作空间', () => {
  vi.stubGlobal('localStorage', undefined)
  expect(saveWorkspacePreference('one', 'last', 'c')).toBe(false)
  expect(workspaceStart('one', memberships)).toMatchObject({ spaceId: 'a', page: '空间概览' })
})
