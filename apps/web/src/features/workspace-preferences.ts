import { useEffect, useRef, useState } from 'react'
import type { Workspace } from '@shunhua/contracts'

export const startPages = ['空间概览', '智能体', '调用拓扑', '调用记录'] as const
type Memberships = Workspace['memberships']
type Field = 'space' | 'page' | 'last'
const key = (userId: string, field: Field) => 'shunhua.workspace.' + userId + '.' + field

// 上次访问和固定选择分别保存，切换空间时不会改写设置。
function read(userId: string, field: Field) {
  try {
    return localStorage.getItem(key(userId, field)) ?? ''
  } catch {
    return ''
  }
}

export function saveWorkspacePreference(userId: string, field: Field, value: string) {
  try {
    if (value) localStorage.setItem(key(userId, field), value)
    else localStorage.removeItem(key(userId, field))
    return true
  } catch {
    return false
  }
}

function available(spaceId: string, memberships: Memberships) {
  return memberships.some(({ space }) => space.id === spaceId) ? spaceId : ''
}

const startPage = (value: string) => startPages.find((page) => page === value)
const savedPage = (userId: string) => startPage(read(userId, 'page')) ?? startPages[0]

export function workspaceStart(userId: string, memberships: Memberships) {
  const pinned = read(userId, 'space')
  const spaceId =
    available(pinned, memberships) ||
    available(read(userId, 'last'), memberships) ||
    memberships.at(0)?.space.id
  return { pinned, spaceId, page: spaceId ? savedPage(userId) : startPages[0] }
}

export function clearMissingPin(userId: string, memberships: Memberships, known: string[]) {
  const pin = read(userId, 'space')
  if (pin && known.includes(pin) && !available(pin, memberships)) {
    saveWorkspacePreference(userId, 'space', '')
  }
}

export function useWorkspaceStart(userId: string, memberships: Memberships) {
  const [start] = useState(() => workspaceStart(userId, memberships))
  // 仅清理启动时读到或本页曾见过的空间，保留其他标签页新加入后选定的空间。
  const known = useRef([start.pinned])
  useEffect(() => {
    clearMissingPin(userId, memberships, known.current)
    known.current = memberships.map(({ space }) => space.id)
  }, [userId, memberships])
  return start
}

export function useWorkspacePreferences(userId: string, memberships: Memberships) {
  const [spaceId, selectSpace] = useState(() => read(userId, 'space'))
  const [page, selectPage] = useState(() => savedPage(userId))
  const [saveFailed, setSaveFailed] = useState(false)
  if (spaceId && !available(spaceId, memberships)) selectSpace('')
  return {
    spaceId,
    page,
    saveFailed,
    setSpaceId(spaceId: string) {
      if (spaceId && !available(spaceId, memberships)) return
      const saved = saveWorkspacePreference(userId, 'space', spaceId)
      setSaveFailed(!saved)
      if (saved) selectSpace(spaceId)
    },
    setPage(value: string) {
      const page = startPage(value)
      if (!page) return
      const saved = saveWorkspacePreference(userId, 'page', page)
      setSaveFailed(!saved)
      if (saved) selectPage(page)
    },
  }
}
