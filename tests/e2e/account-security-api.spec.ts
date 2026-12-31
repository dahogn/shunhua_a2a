import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext } from '@playwright/test'
import type { AccountSecurity } from '../../packages/contracts/src/index.js'
import { signupWithRetry } from './signup.js'

const headers = {
  'X-Shunhua': 'web',
  Origin: new URL(process.env.WEB_URL ?? 'http://127.0.0.1:5191').origin,
}
const security = '/api/me/security'
const revoke = '/api/me/sessions/revoke'

async function register(client: APIRequestContext) {
  const login = { email: randomUUID() + '@example.test', password: randomUUID() }
  const response = await signupWithRetry(() =>
    client.post('/api/auth/sign-up/email', { headers, data: { ...login, name: '临时成员' } }),
  )
  expect(response.ok()).toBe(true)
  const viewer = { ...headers, 'X-Shunhua-Viewer': (await response.json()).user.id as string }
  return { login, viewer }
}

async function read(
  client: APIRequestContext,
  viewer: Record<string, string>,
): Promise<AccountSecurity> {
  const response = await client.get(security, { headers: viewer })
  expect(response.status()).toBe(200)
  expect(response.headers()['cache-control']).toContain('no-store')
  return response.json()
}

test('仅能读取本人的安全信息和退出本人的其他设备，换号与并发撤销时重新核对身份', async ({
  request,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90000)
  const other = await playwright.request.newContext({ baseURL })
  const guest = await playwright.request.newContext({ baseURL })
  try {
    const { login, viewer } = await register(request)
    const foreign = await register(guest)
    const others = { others: true }
    const end = (data: object, client = request) => client.post(revoke, { headers: viewer, data })
    expect((await other.get(security, { headers: viewer })).status()).toBe(401)
    expect((await end(others, other)).status()).toBe(401)
    const signIn = (password: string) =>
      signupWithRetry(() =>
        other.post('/api/auth/sign-in/email', {
          headers: {
            ...headers,
            'User-Agent': 'test token=secretValue shu_agent_' + 'x'.repeat(43),
          },
          data: { email: login.email, password },
        }),
      )
    expect((await signIn(randomUUID())).status()).toBe(401)
    expect((await signIn(login.password)).ok()).toBe(true)

    const info = await read(request, viewer)
    expect(info.sessions.map((entry) => entry.current)).toEqual([true, false])
    expect(info.logins.map((entry) => entry.success)).toEqual([true, false, true])
    expect(Object.keys(info.sessions[0]).sort()).toEqual([
      'createdAt',
      'current',
      'expiresAt',
      'id',
      'ipAddress',
      'userAgent',
    ])
    expect(Object.keys(info.logins[0]).sort()).toEqual([
      'createdAt',
      'id',
      'ipAddress',
      'success',
      'userAgent',
    ])
    const raw = JSON.stringify(info)
    expect(
      [login.email, login.password, 'shu_agent_', 'secretValue'].some((s) => raw.includes(s)),
    ).toBe(false)
    const [current, remote] = info.sessions
    expect((await read(other, viewer)).sessions[0].id === remote.id).toBe(true)
    const foreignInfo = await read(guest, foreign.viewer)
    expect(foreignInfo.logins.length).toBe(1)

    expect((await request.get(security)).status()).toBe(403)
    expect((await guest.get(security, { headers: viewer })).status()).toBe(403)
    expect((await end(others, guest)).status()).toBe(403)
    expect((await end({ id: foreignInfo.sessions[0].id })).status()).toBe(404)
    expect((await request.post(revoke, { data: others })).status()).toBe(403)
    const crossOrigin = { ...viewer, Origin: 'https://other.example.test' }
    expect((await request.post(revoke, { headers: crossOrigin, data: others })).status()).toBe(403)
    for (const invalid of [
      {},
      { id: current.id },
      { id: '' },
      { others: false },
      { ...others, id: remote.id },
    ])
      expect((await end(invalid)).status()).toBe(400)

    expect(await (await end({ id: remote.id })).json()).toEqual({ count: 1 })
    expect((await end({ id: remote.id })).status()).toBe(404)
    expect((await other.get('/api/me')).status()).toBe(401)
    expect(await (await end(others)).json()).toEqual({ count: 0 })

    expect((await signIn(login.password)).ok()).toBe(true)
    const results = await Promise.all([end(others), end(others, other)])
    expect(results.map((response) => response.status()).sort()).toEqual([201, 401])
    const survivor = results[0].ok() ? request : other
    expect((await read(survivor, viewer)).sessions.map((entry) => entry.current)).toEqual([true])
    expect((await guest.get('/api/me')).status()).toBe(200)
  } finally {
    await other.dispose()
    await guest.dispose()
  }
})
