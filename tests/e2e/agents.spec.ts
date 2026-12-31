import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { cardUrl as source } from '../../lab/roles.ts'
import { register } from './signup.js'
import { rejectedServer } from './card-source.js'

const headers = { 'X-Shunhua': 'web' }
const cardUrl = source('search')
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
async function signup(page: Page, name: string) {
  const email = randomUUID() + '@example.test'
  const result = await register(page, { email, name, password: randomUUID() })
  expect(result.ok()).toBeTruthy()
  return (await result.json()).user
}
async function create(page: Page, name: string) {
  return (await (await page.request.post('/api/spaces', { headers, data: { name } })).json()).id
}

test('个人密钥随成员退出或移除撤销，重新加入后需重新签发', async ({ page, browser }) => {
  test.setTimeout(60000)
  const admin = await browser.newPage()
  try {
    const member = await signup(page, '成员')
    await signup(admin, '空间所有者')
    const lab = await create(admin, '实验室')
    const course = await create(page, '课程')
    const space = '/api/spaces/' + lab
    const path = space + '/me/key'
    const coursePath = '/api/spaces/' + course + '/me/key'
    const issue = async (url: string) => {
      expect((await page.request.post(url, { headers })).ok()).toBe(true)
      const res = await page.request.post(url + '/reveal', { headers })
      expect(res.headers()['cache-control']).toBe('no-store')
      return (await res.json()).key as string
    }
    const access = async (id: string, key: string) =>
      (
        await page.request.get('/spaces/' + id + '/agents', {
          headers: { Authorization: 'Bearer ' + key },
        })
      ).status()
    const join = async () => {
      const invite = await admin.request.post(space + '/invitations', {
        headers,
        data: { email: member.email },
      })
      const accept = space + '/invitations/' + (await invite.json()).id + '/accept'
      expect((await page.request.post(accept, { headers })).ok()).toBe(true)
      expect(await (await page.request.get(path)).json()).toEqual({
        keyPrefix: null,
        keyCreatedAt: null,
        keyUsedAt: null,
        keyExpiresAt: null,
        keyRevokedAt: null,
        keyStatus: 'missing',
      })
    }
    const other = await issue(coursePath)
    await join()
    for (const actor of [page, admin]) {
      const key = await issue(path)
      expect(await access(lab, key)).toBe(200)
      expect((await admin.request.post(path + '/reveal', { headers })).status()).toBe(404)
      expect(await (await admin.request.get(space + '/members')).text()).not.toMatch(
        /keyHash|keyCipher|keyPrefix/,
      )
      const removed = await actor.request.delete(space + '/members/' + member.id, { headers })
      expect(removed.ok()).toBe(true)
      expect(await access(lab, key)).toBe(401)
      for (const method of ['GET', 'POST', 'DELETE'])
        expect((await page.request.fetch(path, { method, headers })).status()).toBe(403)
      expect((await page.request.post(path + '/reveal', { headers })).status()).toBe(403)
      await join()
      expect(await access(lab, key)).toBe(401)
      expect(await access(course, other)).toBe(200)
    }
    await page.request.delete(coursePath, { headers })
  } finally {
    await admin.close()
  }
})

test('空间内注册、同步、停用与负责人交接', async ({ page, browser }) => {
  test.setTimeout(60000)
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } })
  try {
    expect((await guest.request.get('/api/spaces/unknown/registry')).status()).toBe(401)
    const owner = await signup(page, '小王')
    await signup(guest, '小李')
    const a = await create(page, '研究组')
    const b = await create(guest, '课程组')
    const c = await create(guest, '其他空间')
    const space = '/api/spaces/' + b
    const catalog = space + '/agents'
    async function join() {
      const invite = await guest.request.post(space + '/invitations', {
        headers,
        data: { email: owner.email },
      })
      const result = await page.request.post(
        space + '/invitations/' + (await invite.json()).id + '/accept',
        { headers },
      )
      expect(result.ok()).toBeTruthy()
    }
    await join()
    await page.goto('/workspace')
    await click(page, '课程组')
    await click(page, '智能体')
    await click(page, '接入智能体')
    await click(page, '已支持 A2A')
    await page.getByLabel('Agent Card URL').fill(cardUrl)
    await click(page, '读取卡片')
    await expect(page.getByRole('dialog')).toContainText('已选中')
    await expect(page.getByRole('dialog')).toContainText('此服务要求 HTTP Bearer')
    await page.getByLabel('上游 Bearer 令牌').fill(randomUUID())
    await click(page, '接入 Server')
    await expect(page.locator('article')).toHaveCount(1)
    await expect(page.locator('article')).toContainText('在线体验')
    await click(page, '管理')
    const sheet = page.getByRole('dialog', { name: '文献检索助手' })
    await expect(sheet).toContainText('添加 Client')
    await expect(page.getByRole('button', { name: /查看密钥|重置密钥|创建密钥/ })).toHaveCount(0)
    const registry = space + '/registry'
    const mine = async () => (await page.request.get(registry)).json()
    const [server] = await mine()
    const { id } = server
    const path = registry + '/' + id
    const detail = catalog + '/' + id
    expect(server).toMatchObject({ client: false, keyPrefix: null, keyCreatedAt: null })
    for (const action of ['/key', '/key/reveal'])
      expect((await page.request.post(path + action, { headers })).status()).toBe(409)
    expect((await page.request.post(registry, { headers, data: { cardUrl } })).status()).toBe(400)
    expect(
      (await page.request.post(registry, { headers, data: rejectedServer('search') })).status(),
    ).toBe(409)
    expect((await guest.request.delete(path + '/server/auth', { headers })).status()).toBe(403)
    expect((await guest.request.get(path + '/forms')).status()).toBe(403)
    expect((await guest.request.put(path + '/forms', { headers, data: {} })).status()).toBe(403)
    expect(
      (await guest.request.post(path + '/preview', { headers, data: { cardUrl } })).status(),
    ).toBe(403)
    await click(page, '添加 Client')
    await click(page, '确认添加')
    await expect(sheet).toContainText('密钥状态 · 未签发')
    expect((await page.request.post(path + '/key/reveal', { headers })).status()).toBe(404)
    await expect(sheet.getByRole('button', { name: '创建密钥' })).toHaveCount(0)
    await click(page, '管理密钥')
    const keyRow = page.getByRole('row').filter({ hasText: '文献检索助手' })
    await expect(keyRow).toBeInViewport()
    await keyRow.getByRole('button', { name: '创建密钥' }).click()
    await click(page, '确认创建')
    await click(page, '查看密钥')
    const ephemeral = await page.locator('code.select-all').innerText()
    expect(ephemeral.startsWith('shu_agent_')).toBeTruthy()
    await click(page, '隐藏密钥')
    await click(page, '智能体')
    await click(page, '管理')
    await expect(sheet).toContainText('密钥状态 · 有效')
    await expect(sheet.getByLabel('原始服务端点', { exact: true })).toBeVisible()
    expect((await guest.request.get(path + '/card')).status()).toBe(403)
    expect((await (await guest.request.get(registry)).json())[0].keyPrefix).toBeNull()
    expect((await page.request.post(path + '/key/reveal')).status()).toBe(403)
    const reveal = await page.request.post(path + '/key/reveal', { headers })
    expect(reveal.headers()['cache-control']).toBe('no-store')
    expect((await reveal.json()).key === ephemeral).toBe(true)
    expect(JSON.stringify(await mine())).not.toMatch(/keyCipher|keyHash/)
    for (const suffix of ['/sync', '/key', '/key/reveal'])
      expect((await guest.request.post(path + suffix, { headers })).status()).toBe(403)
    expect((await guest.request.delete(path, { headers })).status()).toBe(403)
    expect(
      (await guest.request.put(path + '/server', { headers, data: { cardUrl } })).status(),
    ).toBe(403)
    expect((await guest.request.get('/api/spaces/' + a + '/agents')).status()).toBe(403)
    expect(
      (
        await guest.request.post('/api/spaces/' + a + '/registry/preview', {
          headers,
          data: { cardUrl },
        })
      ).status(),
    ).toBe(403)
    expect((await page.request.get('/api/spaces/' + a + '/agents/' + id)).status()).toBe(404)
    expect((await guest.request.get('/api/spaces/' + c + '/agents/' + id)).status()).toBe(404)
    for (const term of ['检索', 'doi', '文献检索', 'CROSSREF', '%', '_']) {
      const list = await (await guest.request.get(catalog, { params: { q: term } })).json()
      expect(list).toHaveLength(term.length === 1 ? 0 : 1)
    }
    await guest.goto('/workspace')
    await click(guest, '课程组')
    const navigation = guest.getByRole('navigation', { name: '空间功能' })
    expect(await navigation.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(navigation.getByRole('button', { name: '智能体', exact: true })).toBeInViewport()
    await click(guest, '智能体')
    const search = guest.getByLabel('搜索智能体')
    await search.fill('不存在')
    await expect(guest.getByText('未找到匹配的智能体')).toBeVisible()
    await search.fill('文献')
    await click(guest, '详情')
    expect((await guest.request.post(path + '/key/reveal', { headers })).status()).toBe(403)
    await expect(guest.getByRole('dialog')).toContainText('Crossref')
    await expect(guest.getByText('JSONRPC · 1.0')).toBeVisible()
    const chat = guest.getByRole('dialog')
    await chat.getByRole('tab', { name: '接入信息' }).click()
    await expect(chat.getByLabel('空间网关服务端点', { exact: true })).toHaveValue(
      new RegExp(id + '/$'),
    )
    await expect(chat.getByLabel('原始服务端点')).toHaveCount(0)
    await click(guest, '关闭')
    await guest
      .locator('article')
      .getByRole('button', { name: /运行状态/ })
      .click()
    await chat.getByRole('button', { name: '检测', exact: true }).click()
    await expect(chat).toContainText('服务接口 · 可达')
    await click(guest, '关闭')
    await click(guest, '在线体验')
    // 相同卡片地址的新注册不能借用原身份的上游密钥。
    await chat.getByLabel('消息').fill('你好A2A')
    await click(guest, '发送')
    await expect(chat.getByRole('alert')).toContainText('上游认证失败')
    expect(await chat.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await click(guest, '关闭')
    const records = space + '/invocations'
    const list = await (await page.request.get(records)).json()
    expect(list.total).toBe(1)
    const invocation = records + '/' + list.items[0].id
    const observed = await page.request.get(invocation)
    expect(observed.headers()['cache-control']).toBe('no-store')
    expect((await observed.json()).events[0].payload.params.message.parts[0].text).toBe('你好A2A')
    expect(
      (await page.request.get('/api/spaces/' + a + '/invocations/' + list.items[0].id)).status(),
    ).toBe(404)
    expect((await (await page.request.get('/api/spaces/' + a + '/invocations')).json()).total).toBe(
      0,
    )
    await guest
      .locator('article')
      .getByRole('button', { name: /运行状态/ })
      .click()
    await click(guest, '查看调用记录')
    await expect(guest.getByRole('button', { name: /目标 · 文献检索助手/ })).toBeVisible()
    await guest.getByRole('row', { name: /文献检索助手.*上游认证失败/ }).click()
    await expect(chat).toContainText('你好A2A')
    await chat.getByRole('tab', { name: '协议视图' }).click()
    await expect(chat.locator('pre').last()).toContainText('上游认证失败')
    expect(await chat.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await click(guest, '关闭')
    await click(guest, '智能体')
    const snapshot = async () => (await guest.request.get(detail)).json()
    expect(await snapshot()).not.toHaveProperty('cardUrl')
    expect(
      (
        await page.request.put(path + '/server', {
          headers,
          data: { cardUrl: 'http://127.0.0.1/invalid' },
        })
      ).status(),
    ).toBe(400)
    expect((await snapshot()).card.version).toBe('1.0.0')
    await click(page, '同步')
    await click(page, '确认同步')
    await expect(sheet).toContainText('小王 · 1.0.0')
    await click(page, '编辑 Server')
    const editor = page.getByRole('dialog', { name: '编辑 Server' })
    await editor.getByLabel('Agent Card URL').fill(source('reader'))
    await click(page, '读取卡片')
    await expect(page.getByText(/接口地址已变更/)).toBeVisible()
    await expect(page.getByRole('button', { name: '保存并同步' })).toBeDisabled()
    await editor.getByRole('combobox', { name: '服务端认证' }).click()
    await page
      .getByRole('group', { name: '手动配置' })
      .getByRole('option', { name: 'Bearer Token' })
      .click()
    await editor.getByLabel('上游 Bearer 令牌').fill(randomUUID())
    await click(page, '保存并同步')
    await expect(
      page
        .getByRole('dialog', { name: '论文研读助手' })
        .getByLabel('原始 Agent Card URL', { exact: true }),
    ).toHaveValue(source('reader'))
    await click(page, '停用')
    await click(page, '确认停用')
    await expect(page.getByRole('dialog').getByText('已停用')).toBeVisible()
    expect((await guest.request.get(detail)).status()).toBe(404)
    expect(await (await guest.request.get(catalog)).json()).toEqual([])
    await click(page, '启用')
    await click(page, '确认启用')
    await expect(page.getByRole('dialog').getByText('已启用').last()).toBeVisible()
    await expect.poll(async () => (await guest.request.get(detail)).status()).toBe(200)
    const access = async (token: string) =>
      (
        await page.request.get('/spaces/' + b + '/agents', {
          headers: { Authorization: 'Bearer ' + token },
        })
      ).status()
    expect((await guest.request.patch(path, { headers, data: { disabled: true } })).ok()).toBe(true)
    expect((await page.request.patch(path, { headers, data: { disabled: false } })).status()).toBe(
      403,
    )
    expect(await access(ephemeral)).toBe(401)
    expect((await guest.request.patch(path, { headers, data: { disabled: false } })).ok()).toBe(
      true,
    )
    expect((await guest.request.delete(space + '/members/' + owner.id, { headers })).ok()).toBe(
      true,
    )
    for (const url of [records, invocation, registry, detail])
      expect((await page.request.get(url)).status()).toBe(403)
    expect((await page.request.post(path + '/key', { headers })).status()).toBe(403)
    expect(await access(ephemeral)).toBe(200)
    expect((await guest.request.get(invocation)).ok()).toBe(true)
    expect((await snapshot()).manager).toBe('待接管')
    await join()
    expect(await mine()).toEqual([])
    expect((await page.request.get(detail)).ok()).toBe(true)
    for (const suffix of ['/sync', '/key', '/key/reveal', '/takeover', '/client'])
      expect((await page.request.post(path + suffix, { headers })).status()).toBe(403)
    expect((await page.request.delete(path, { headers })).status()).toBe(403)
    await page.reload()
    await click(page, '课程组')
    await click(page, '智能体')
    await expect(page.getByRole('article')).toContainText('在线体验')
    await expect(page.getByRole('button', { name: '管理', exact: true })).toHaveCount(0)
    await click(page, '详情')
    await expect(page.getByRole('tab', { name: '管理' })).toHaveCount(0)
    await click(page, '关闭')
    await click(page, '开发者设置')
    await expect(page.getByText(/已支持 A2A → 发起调用 · Client/)).toBeVisible()
    await expect(page.getByRole('row')).toHaveCount(0)
    await expect(guest.getByRole('heading', { name: '论文研读助手' })).toBeVisible({
      timeout: 20000,
    })
    await click(guest, '管理')
    await click(guest, '接管')
    await click(guest, '确认接管')
    await click(guest, '管理密钥')
    await expect(guest.getByText(/原密钥仍可调用/)).toBeVisible()
    const inherited = guest.getByRole('row').filter({ hasText: '论文研读助手' })
    await expect(inherited).toContainText(/签发于.*到期时间.*最后使用/)
    await expect(inherited.getByRole('button', { name: '查看密钥' })).toHaveCount(0)
    await inherited.screenshot({
      path: test.info().outputPath('handover.png'),
      mask: [inherited.locator('code')],
      maskColor: '#64748b',
    })
    expect((await guest.request.post(path + '/key/reveal', { headers })).status()).toBe(404)
    expect(await access(ephemeral)).toBe(200)
    await click(guest, '重置密钥')
    await click(guest, '确认重置')
    await click(guest, '查看密钥')
    expect(await access(ephemeral)).toBe(401)
    const rotated = await guest.locator('code.select-all').innerText()
    expect(await access(rotated)).toBe(200)
    await click(guest, '隐藏密钥')
    await click(guest, '智能体')
    await click(guest, '管理')
    await click(guest, '移除令牌')
    await click(guest, '确认移除')
    await expect(guest.getByText(/需配置上游凭证/)).toBeVisible()
    expect(await access(rotated)).toBe(200)
    expect((await guest.request.get(detail)).status()).toBe(404)
    expect((await guest.request.post(path + '/sync', { headers })).status()).toBe(400)
    const upstream = rejectedServer('reader').upstream
    expect((await guest.request.post(path + '/sync', { headers, data: { upstream } })).ok()).toBe(
      true,
    )
    expect((await guest.request.get(detail)).status()).toBe(200)
    await click(guest, '停用 Client')
    await click(guest, '确认停用 Client')
    await expect(guest.getByRole('button', { name: '启用 Client', exact: true })).toBeVisible()
    expect(await access(rotated)).toBe(401)
    expect((await guest.request.get(detail)).status()).toBe(200)
    await click(guest, '管理密钥')
    await click(guest, '撤销')
    await click(guest, '确认撤销')
    await expect(guest.getByRole('row')).toHaveCount(0)
    await click(guest, '智能体')
    await click(guest, '管理')
    await click(guest, '删除')
    await click(guest, '确认删除')
    await expect(guest.getByText(/还没有智能体/)).toBeVisible()
    expect((await guest.request.get(detail)).status()).toBe(404)
  } finally {
    await guest.close()
  }
})

test('同一服务的上游认证诊断在空间间隔离', async ({ page }) => {
  await signup(page, '服务测试')
  const a = await create(page, '故障测试')
  const b = await create(page, '隔离空间')
  try {
    const post = (path: string, data?: unknown) =>
      page.request.post('/api/' + path, { headers, data })
    const registry = (space: string) => 'spaces/' + space + '/registry'
    const add = async (space: string) =>
      (await (await post(registry(space), rejectedServer('search'))).json()).id
    const ids = new Map([
      [a, await add(a)],
      [b, await add(b)],
    ])
    const info = async (space: string) =>
      (await (await page.request.get('/api/spaces/' + space + '/agents/' + ids.get(space))).json())
        .health
    // 共享开发库的巡检队列可能跨多个批次，只探测本次刚注册的服务。
    for (const [space, id] of ids)
      expect((await post('spaces/' + space + '/agents/' + id + '/check')).ok()).toBe(true)
    expect((await info(a)).status).toBe('正常')
    expect((await info(a)).lastCall).toBeNull()
    await page.goto('/workspace')
    await click(page, '故障测试')
    await click(page, '智能体')
    await click(page, '在线体验')
    const chat = page.getByRole('dialog')
    await chat.getByLabel('消息').fill('示例内容')
    await click(page, '发送')
    await expect(chat.getByRole('alert')).toContainText('上游认证失败')
    await click(page, '关闭')
    await click(page, '调用记录')
    await expect(page.locator('table')).toContainText('上游认证失败')
    expect((await info(b)).lastCall).toBeNull()
    expect((await info(a)).lastCall.failure).toBe('AUTH')
    const logs = await (await page.request.get('/api/spaces/' + a + '/invocations')).json()
    expect(JSON.stringify(logs)).not.toMatch(/lab-search|示例内容|shu_(agent|user)_/)
  } finally {
    for (const [id, name] of [
      [a, '故障测试'],
      [b, '隔离空间'],
    ])
      expect(
        (await page.request.delete('/api/spaces/' + id, { headers, data: { name } })).ok(),
      ).toBe(true)
  }
})
