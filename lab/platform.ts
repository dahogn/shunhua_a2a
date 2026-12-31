import { readFileSync } from 'node:fs'
import { parseSseStream } from '@a2a-js/sdk'
import { email, folder } from './roles.ts'

export async function login(origin: string, create = false) {
  const password = readFileSync(folder + '/password', 'utf8').trim()
  let cookie = ''
  async function api(
    path: string,
    data?: unknown,
    method = data ? 'POST' : 'GET',
    options?: { conversationId?: string; stream?: boolean },
  ) {
    const response = await fetch(origin + '/api/' + path, {
      method,
      redirect: 'error',
      headers: {
        'X-Shunhua': 'web',
        'Content-Type': 'application/json',
        Origin: origin,
        ...(cookie ? { cookie } : {}),
        ...(path.endsWith('/playground') ? { 'A2A-Version': '1.0' } : {}),
        ...(options?.stream ? { Accept: 'text/event-stream' } : {}),
        ...(options?.conversationId ? { 'X-Shunhua-Conversation-Id': options.conversationId } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(path.endsWith('/playground') ? 305000 : 30000),
    })
    if (options?.stream) return response
    if (!response.ok) throw new Error(path + ' HTTP ' + response.status)
    if (path.includes('/canvas?')) {
      try {
        for await (const event of parseSseStream(response)) {
          if (event.data) return JSON.parse(event.data)
        }
        throw new Error('未收到画布快照')
      } finally {
        await response.body?.cancel()
      }
    }
    if (path.startsWith('auth/'))
      cookie = response.headers
        .getSetCookie()
        .map((s) => s.split(';')[0])
        .join('; ')
    const raw = await response.text()
    return raw ? JSON.parse(raw) : undefined
  }
  try {
    await api('auth/sign-in/email', { email, password })
  } catch (err) {
    if (!create || !(err instanceof Error) || !err.message.endsWith('401')) throw err
    await api('auth/sign-up/email', { email, password, name: 'Research Lab' })
  }
  return api
}
