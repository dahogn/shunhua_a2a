import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { registerAdmin, releaseAdmin } from './admin-fixture.js'
import { signupWithRetry } from './signup.js'

test.skip(!!process.env.WEB_URL, '临时管理员仅用于本机开发库')

const headers = { 'X-Shunhua': 'web', Origin: 'http://127.0.0.1:5191' }
const users = '/api/admin/users'
const logs = '/api/admin/logs?kind='

test('并发撤销管理员权限时只允许仍然在任的管理员提交', async ({ page, browser }) => {
  test.setTimeout(90000)
  const second = await browser.newPage()
  const first = await registerAdmin(page)
  const demote = (actor: Page, id: string) =>
    actor.request.patch(users + '/' + id, { headers, data: { role: 'USER' } })
  try {
    expect((await demote(page, first.id)).status()).toBe(403)
    const other = await registerAdmin(second)
    try {
      const results = await Promise.all([demote(page, other.id), demote(second, first.id)])
      const statuses = results.map((r) => r.status())
      expect(statuses.filter((s) => s === 200)).toHaveLength(1)
      expect(statuses.filter((s) => s === 401 || s === 403)).toHaveLength(1)
      const [winner, loser] = results[0].ok() ? [page, second] : [second, page]
      expect((await winner.request.get(users)).status()).toBe(200)
      expect((await loser.request.get('/api/me')).status()).toBe(401)
    } finally {
      await releaseAdmin(other.id)
    }
  } finally {
    await releaseAdmin(first.id)
    await second.close()
  }
})

test('账号管理、批量停用、会话和个人密钥撤销遵守平台与空间权限边界', async ({ page, browser }) => {
  test.setTimeout(90000)
  const guest = await browser.newPage()
  const admin = await registerAdmin(page)
  try {
    const suffix = randomUUID()
    const email = 'a-' + suffix + '@example.test'
    const password = randomUUID()
    const next = randomUUID()
    async function create(email: string) {
      const result = await page.request.post(users, {
        headers,
        data: { email, password, name: '课题组成员', department: '数学系' },
      })
      expect(result.status()).toBe(201)
      return (await result.json()).id as string
    }
    const invalid = { name: 'shl_' + 'x'.repeat(40) }
    const rejected = await page.request.post(users, {
      headers,
      data: { email, password, ...invalid },
    })
    expect(rejected.status()).toBe(400)
    const id = await create(email)
    const other = await create('b-' + suffix + '@example.test')
    const path = users + '/' + id
    expect((await page.request.patch(path, { headers, data: invalid })).status()).toBe(400)
    const filter = users + '?role=USER&q=' + suffix + '&sort=email&order=asc&pageSize=1'
    expect(await (await page.request.get(filter)).json()).toMatchObject({
      total: 2,
      items: [{ id, email, mustChangePassword: true }],
    })
    expect(await (await page.request.get(filter + '&page=2')).json()).toMatchObject({
      total: 2,
      items: [{ id: other }],
    })
    const login = (password: string) =>
      signupWithRetry(() =>
        guest.request.post('/api/auth/sign-in/email', { headers, data: { email, password } }),
      )
    expect((await login(password)).ok()).toBe(true)
    const createSpace = () =>
      guest.request.post('/api/spaces', { headers, data: { name: '独立空间' } })
    expect((await createSpace()).status()).toBe(403)
    const changed = await signupWithRetry(() =>
      guest.request.post('/api/auth/change-password', {
        headers: { ...headers, 'X-Shunhua-Viewer': id },
        data: { currentPassword: password, newPassword: next },
      }),
    )
    expect(changed.status()).toBe(200)
    expect((await guest.request.get(path)).status()).toBe(403)
    expect((await guest.request.get(logs + 'audit')).status()).toBe(403)
    expect((await guest.request.get('/api/admin/mail')).status()).toBe(403)
    expect((await guest.request.put('/api/admin/mail', { headers, data: {} })).status()).toBe(403)
    expect((await guest.request.post('/api/admin/mail/test', { headers, data: {} })).status()).toBe(
      403,
    )
    expect((await guest.request.delete('/api/admin/mail', { headers })).status()).toBe(403)
    expect((await guest.request.patch(path, { headers, data: { role: 'ADMIN' } })).status()).toBe(
      403,
    )
    const space = await createSpace()
    expect(space.ok()).toBe(true)
    const spaceId = (await space.json()).id
    const keyPath = '/api/spaces/' + spaceId + '/me/key'
    expect((await guest.request.post(keyPath, { headers })).ok()).toBe(true)
    const key = (await (await guest.request.post(keyPath + '/reveal', { headers })).json()).key
    const access = async () =>
      (
        await guest.request.get('/spaces/' + spaceId + '/agents', {
          headers: { Authorization: 'Bearer ' + key },
        })
      ).status()
    expect(await access()).toBe(200)
    expect((await page.request.post(keyPath + '/reveal', { headers })).status()).toBe(403)
    const detail = async () => (await page.request.get(path)).json()
    const info = await detail()
    expect(
      /keyHash|keyCipher|keyPrefix|"password"|"token"|shu_user_/i.test(JSON.stringify(info)),
    ).toBe(false)
    expect(info).toMatchObject({
      spaceCount: 1,
      memberships: [{ spaceId, role: 'OWNER' }],
      keys: [{ spaceId }],
      sessions: [{ id: expect.any(String) }],
      mustChangePassword: false,
    })
    const revoke = (kind: string, id: string) =>
      page.request.post(path + '/revoke', { headers, data: { kind, id } })
    expect((await revoke('session', info.sessions[0].id)).ok()).toBe(true)
    expect((await guest.request.get('/api/me')).status()).toBe(401)
    expect(await access()).toBe(200)
    expect((await login(password)).status()).toBe(401)
    expect((await login(next)).ok()).toBe(true)
    const patch = (data: object) => page.request.patch(path, { headers, data })
    expect((await patch({ name: '研究员', note: '校内成员', identityType: '教师' })).ok()).toBe(
      true,
    )
    expect(await detail()).toMatchObject({ name: '研究员', department: '数学系', note: '校内成员' })
    const download = users + '/export?q=' + suffix
    expect((await guest.request.post(download, { headers })).status()).toBe(403)
    const exported = await (await page.request.post(download, { headers })).json()
    expect(exported).toHaveLength(2)
    expect(exported).toEqual(expect.arrayContaining([expect.objectContaining({ email })]))
    expect(/"note"|"password"|"token"|shu_user_/i.test(JSON.stringify(exported))).toBe(false)
    const batch = (ids: string[], disabled: boolean) =>
      page.request.patch(users, { headers, data: { ids, disabled, reason: '批量测试' } })
    expect((await batch([id, admin.id], true)).status()).toBe(403)
    expect(await access()).toBe(200)
    expect((await batch([id, other], true)).ok()).toBe(true)
    expect((await (await page.request.get(filter + '&status=disabled')).json()).total).toBe(2)
    expect((await guest.request.get('/api/me')).status()).toBe(401)
    expect(await access()).toBe(401)
    expect((await batch([id, other], false)).ok()).toBe(true)
    expect(await access()).toBe(200)
    expect((await revoke('key', spaceId)).ok()).toBe(true)
    expect(await access()).toBe(401)
    expect((await detail()).keys).toEqual([])
    expect(
      (
        await patch({
          disabled: true,
          disabledUntil: new Date(Date.now() + 2000).toISOString(),
          reason: '临时停用',
        })
      ).ok(),
    ).toBe(true)
    expect((await detail()).disabled).toBe(true)
    await expect.poll(async () => (await detail()).disabled, { timeout: 18000 }).toBe(false)
    expect((await patch({ mustChangePassword: true })).ok()).toBe(true)
    expect((await detail()).mustChangePassword).toBe(true)
    const audit = await (await page.request.get(logs + 'audit&userId=' + id)).json()
    const events = await (await page.request.get(logs + 'login&userId=' + id)).json()
    const history = JSON.stringify([audit, events])
    expect([password, next, key].some((value) => history.includes(value))).toBe(false)
    expect(audit.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ actorId: admin.id, action: '停用账号', reason: '批量测试' }),
        expect.objectContaining({ action: '撤销个人密钥' }),
        expect.objectContaining({ action: '定时恢复账号' }),
      ]),
    )
    expect(events.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ email, success: true }),
        expect.objectContaining({ email, success: false }),
      ]),
    )
  } finally {
    await releaseAdmin(admin.id)
    await guest.close()
  }
})
