import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { gatewaySpace } from './gateway-fixture.js'
import { rejectedServer } from './card-source.js'
import { registerAdmin, releaseAdmin } from './admin-fixture.js'
import { signupWithRetry } from './signup.js'

const headers = { 'X-Shunhua': 'web' }

async function signup(client: APIRequestContext, name: string) {
  const email = randomUUID() + '@example.test'
  const response = await signupWithRetry(() =>
    client.post('/api/auth/sign-up/email', {
      headers,
      data: { email, name, password: randomUUID() },
    }),
  )
  expect(response.ok()).toBe(true)
  return (await response.json()).user as { id: string; email: string }
}

test('按所有者搜索空间，数量随目录权限和所有权变化', async ({
  request: owner,
  playwright,
  baseURL,
}) => {
  test.setTimeout(60000)
  const name = '服务展示 ' + randomUUID()
  const { base, space, post, dispose } = await gatewaySpace(owner, name)
  const guest = await playwright.request.newContext({ baseURL })
  const search = (client: APIRequestContext, q: string) =>
    client.get('/api/spaces/discover?q=' + encodeURIComponent(q)).then((r) => r.json())
  try {
    const next = '新所有者 ' + randomUUID().slice(0, 8)
    const { id: viewer } = await signup(guest, next)
    const registry = base + '/registry'
    await post(registry, { name: '调用方' })
    const target = registry + '/' + (await post(registry, rejectedServer('reader'))).id
    const status = (disabled: boolean) => owner.patch(target, { headers, data: { disabled } })
    const listing = { id: space, name, ownerName: name, description: '', request: null }
    expect((await search(guest, name)).items).toEqual([{ ...listing, agentCount: 1 }])
    expect((await status(true)).ok()).toBe(true)
    expect((await search(guest, name)).items).toEqual([{ ...listing, agentCount: 0 }])
    expect((await status(false)).ok()).toBe(true)

    const hidden = { caller: '*', discover: false, invoke: false, observe: false, readBody: false }
    const replace = (revision: number, rules: (typeof hidden)[]) =>
      owner.put(target + '/access', { headers, data: { revision, rules } })
    expect((await replace(0, [hidden])).ok()).toBe(true)
    expect((await search(guest, name)).items).toEqual([{ ...listing, agentCount: 0 }])
    const request = await guest.post(base + '/join-requests', { headers, data: {} })
    await post(base + '/join-requests/' + (await request.json()).id + '/approve')
    const allow = { ...hidden, caller: 'user:' + viewer, discover: true }
    expect((await replace(1, [hidden, allow])).ok()).toBe(true)
    expect((await search(guest, name)).joined).toEqual([
      { id: space, name, ownerName: name, agentCount: 1, role: 'MEMBER', listed: true },
    ])
    expect((await search(owner, name)).joined[0].agentCount).toBe(0)
    expect((await search(owner, next)).joined).toEqual([])
    await post(base + '/members/' + viewer + '/ownership')
    expect((await search(owner, next)).joined).toMatchObject([{ id: space, ownerName: next }])
    const original = (await (await owner.get('/api/me')).json()).user.id
    expect((await guest.post(base + '/members/' + original + '/ownership', { headers })).ok()).toBe(
      true,
    )
  } finally {
    await guest.dispose()
    await dispose()
  }
})

test('平台管理员没有空间审批权，停用后不能获批，正式离开清理申请', async ({
  page,
  request: owner,
  playwright,
  baseURL,
}) => {
  test.skip(!!process.env.WEB_URL, '临时平台管理员仅用于本地开发库')
  test.setTimeout(90000)
  const admin = await registerAdmin(page)
  const guest = await playwright.request.newContext({ baseURL })
  try {
    const { base, dispose } = await gatewaySpace(owner, '账号与申请 ' + randomUUID())
    try {
      const { id, email } = await signup(guest, '临时申请人')
      const target = '/api/admin/users/' + id
      const requests = base + '/join-requests'
      const request = await guest.post(requests, { headers, data: {} })
      expect(request.ok()).toBe(true)
      const approve = requests + '/' + (await request.json()).id + '/approve'
      expect((await page.request.post(approve, { headers })).status()).toBe(403)
      expect((await page.request.patch(target, { headers, data: { disabled: true } })).ok()).toBe(
        true,
      )
      expect((await owner.post(approve, { headers })).status()).toBe(409)
      const data = { email, reason: '结束试用' }
      expect((await page.request.post(target + '/depart', { headers, data })).ok()).toBe(true)
      const roster = await (await owner.get(base + '/members')).json()
      expect(roster.members).toHaveLength(1)
      expect(roster.joinRequests).toEqual([])
      expect((await owner.post(approve, { headers })).status()).toBe(404)
    } finally {
      await dispose()
    }
  } finally {
    await guest.dispose()
    await releaseAdmin(admin.id)
  }
})

test('空间申请仅本人可撤回，审批须核对空间、当前角色和本次申请', async ({
  request: owner,
  playwright,
  baseURL,
}) => {
  test.setTimeout(90000)
  const name = '申请测试 ' + randomUUID()
  const { base, space, post, dispose } = await gatewaySpace(owner, name)
  const member = await playwright.request.newContext({ baseURL })
  const guest = await playwright.request.newContext({ baseURL })
  const discover = '/api/spaces/discover?q=' + encodeURIComponent(name)
  const requests = base + '/join-requests'
  const apply = (client: APIRequestContext, data: object = {}) =>
    client.post(requests, { headers, data })
  let hidden: string | undefined
  try {
    hidden = '/api/spaces/' + (await post('/api/spaces', { name, listed: false })).id
    expect((await guest.get(discover)).status()).toBe(401)
    const { email } = await signup(guest, '申请人')
    const invited = await signup(member, '普通成员')
    const invitation = await post(base + '/invitations', { email: invited.email })
    expect((await apply(member)).status()).toBe(409)
    const accepted = await member.post(base + '/invitations/' + invitation.id + '/accept', {
      headers,
    })
    expect(accepted.ok()).toBe(true)
    const { userId } = await accepted.json()
    const edit = (client: APIRequestContext, listed: boolean, listingRevision: number) =>
      client.patch(base + '/listing', {
        headers,
        data: { listed, description: '', listingRevision },
      })
    expect((await edit(member, false, 0)).status()).toBe(403)
    expect((await apply(member)).status()).toBe(409)
    expect((await guest.post(hidden + '/join-requests', { headers, data: {} })).status()).toBe(404)
    expect((await apply(guest, { role: 'ADMIN' })).status()).toBe(400)
    expect((await apply(guest, { note: 'shu_user_' + 'a'.repeat(43) })).status()).toBe(400)
    const leaked = { description: 'shc_' + 'x'.repeat(43), listed: true, listingRevision: 0 }
    expect((await owner.patch(base + '/listing', { headers, data: leaked })).status()).toBe(400)

    const note = '仅供空间管理者审核'
    const submit = async () => {
      const response = await apply(guest, { note })
      expect(response.ok()).toBe(true)
      return (await response.json()).id as string
    }
    const first = await submit()
    expect((await (await guest.get(discover + '&scope=requests')).json()).total).toBe(1)
    expect((await (await member.get(discover + '&scope=requests')).json()).total).toBe(0)
    expect((await apply(guest)).status()).toBe(409)
    expect((await owner.post(base + '/invitations', { headers, data: { email } })).status()).toBe(
      409,
    )
    expect((await guest.get(base + '/members')).status()).toBe(403)
    expect((await (await member.get(base + '/members')).json()).joinRequests).toEqual([])
    const listing = {
      id: space,
      name,
      ownerName: name,
      agentCount: 0,
      description: '',
      request: null,
    }
    expect((await (await member.get(discover)).json()).items).toEqual([])
    expect((await (await member.get('/api/me')).json()).memberships[0]).not.toHaveProperty(
      'pendingRequests',
    )
    expect((await (await guest.get(discover)).json()).items).toEqual([
      { ...listing, request: { id: first, rejected: false } },
    ])

    const pending = requests + '/' + first
    expect((await member.post(pending + '/approve', { headers })).status()).toBe(403)
    expect((await guest.post(pending + '/approve', { headers })).status()).toBe(403)
    expect((await owner.delete(pending, { headers })).status()).toBe(404)
    expect((await guest.delete(pending, { headers })).ok()).toBe(true)
    const cleared = await submit()
    expect((await owner.post(pending + '/approve', { headers })).status()).toBe(404)
    expect((await edit(owner, false, 0)).ok()).toBe(true)
    expect((await edit(owner, true, 0)).status()).toBe(409)
    expect((await (await guest.get(discover)).json()).items).toEqual([])
    expect((await edit(owner, true, 1)).ok()).toBe(true)
    expect((await (await guest.get(discover)).json()).items).toEqual([listing])
    expect((await owner.post(requests + '/' + cleared + '/approve', { headers })).status()).toBe(
      404,
    )
    const second = await submit()
    const approval = '/join-requests/' + second + '/approve'
    expect((await owner.post(hidden + approval, { headers })).status()).toBe(404)

    const changeRole = (role: 'ADMIN' | 'MEMBER') =>
      owner.patch(base + '/members/' + userId, { headers, data: { role } })
    expect((await changeRole('ADMIN')).ok()).toBe(true)
    expect((await (await member.get(base + '/members')).json()).joinRequests).toMatchObject([
      { id: second, note, user: { email } },
    ])
    expect((await changeRole('MEMBER')).ok()).toBe(true)
    expect((await member.post(base + approval, { headers })).status()).toBe(403)
    expect((await changeRole('ADMIN')).ok()).toBe(true)
    const results = await Promise.all(
      [owner, member].map((client) => client.post(base + approval, { headers })),
    )
    expect(results.filter((r) => r.ok()).length).toBe(1)
    expect(results.find((r) => !r.ok())?.status()).toBe(404)
    expect((await (await guest.get('/api/me')).json()).memberships).toMatchObject([
      { space: { id: space }, role: 'MEMBER' },
    ])
  } finally {
    if (hidden)
      expect.soft((await owner.delete(hidden, { headers, data: { name } })).ok()).toBe(true)
    await Promise.all([dispose(), member.dispose(), guest.dispose()])
  }
})
