import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { rejectedServer } from './card-source.js'
import { register, signupWithRetry } from './signup.js'

const headers = {
  'X-Shunhua': 'web',
  Origin: new URL(process.env.WEB_URL ?? 'http://127.0.0.1:5191').origin,
}
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
async function settings(page: Page, name: string) {
  await click(page, '账户菜单')
  await page.getByRole('menuitem', { name: '设置' }).click()
  await page.getByRole('tab', { name }).click()
  return page.getByRole('dialog', { name: '设置' })
}

test('个人资料只允许修改本人的显示名称，成员与智能体详情同步', async ({ page, browser }) => {
  test.setTimeout(60000)
  const other = await browser.newPage()
  try {
    const email = randomUUID() + '@example.test'
    const password = randomUUID()
    const registration = await register(page, { name: '小王', email, password })
    const registered = await registration.json()
    expect(Object.keys(registered)).toEqual(['user'])
    const viewer = { ...headers, 'X-Shunhua-Viewer': registered.user.id }
    const guest = await register(other, {
      name: '同事',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const { user } = await guest.json()
    const space = await page.request.post('/api/spaces', { headers, data: { name: '资料验证' } })
    const path = '/api/spaces/' + (await space.json()).id
    expect(
      (
        await page.request.post(path + '/registry', { headers, data: rejectedServer('reader') })
      ).ok(),
    ).toBe(true)
    const profile = '/api/auth/update-user'
    for (const data of [
      { name: '   ' },
      { name: '长'.repeat(65) },
      { name: 'shu_agent_' + 'x'.repeat(43) },
      { name: 'shc_' + 'x'.repeat(43) },
      { name: '冒名', id: user.id },
      { name: '冒名', email: user.email },
      { name: '冒名', role: 'ADMIN' },
    ]) {
      expect((await page.request.post(profile, { headers: viewer, data })).status()).toBe(400)
    }
    expect(
      (await other.request.post(profile, { headers: viewer, data: { name: '过期草稿' } })).status(),
    ).toBe(403)
    expect((await (await other.request.get('/api/me')).json()).user.name).toBe('同事')
    await page.goto('/workspace')
    await click(page, '空间设置')
    const dialog = await settings(page, '个人资料')
    await expect(dialog.getByText(email, { exact: true })).toBeVisible()
    const input = dialog.getByLabel('显示名称')
    await expect(input).toHaveValue('小王')
    const bounds = await dialog.boundingBox()
    const tabs = dialog.getByRole('tablist')
    const location = await tabs.boundingBox()
    await input.fill('未完成的名称')
    for (const name of ['通用设置', '安全设置', '个人资料']) {
      await dialog.getByRole('tab', { name }).click()
      expect(await dialog.boundingBox()).toEqual(bounds)
      expect(await tabs.boundingBox()).toEqual(location)
    }
    await expect(input).toHaveValue('未完成的名称')
    await input.fill('shu_user_' + 'a'.repeat(43))
    await click(page, '保存修改')
    await expect(dialog.getByRole('alert')).toHaveText('姓名不能包含密钥')
    await input.fill('  王老师  ')
    await click(page, '保存修改')
    await expect(dialog.getByRole('status')).toHaveText('显示名称已更新')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '账户菜单' })).toContainText('王老师')
    await expect(page.getByRole('main').getByText('王老师')).toBeVisible()
    await click(page, '智能体')
    await click(page, '管理')
    await expect(page.getByRole('dialog')).toContainText('负责人 · 王老师')
    await page.keyboard.press('Escape')
    await click(page, '账户菜单')
    await page.getByRole('menuitem', { name: '退出登录' }).click()
    await expect(page).toHaveURL(/\/login$/)
    const login = await signupWithRetry(() =>
      page.request.post('/api/auth/sign-in/email', { headers, data: { email, password } }),
    )
    expect(Object.keys(await login.json())).toEqual(['user'])
    expect(await (await page.request.get('/api/me')).json()).toMatchObject({
      user: { name: '王老师', email, role: 'USER' },
      memberships: [{ role: 'OWNER' }],
    })
  } finally {
    await other.close()
  }
})

test('改密后其他会话退出，当前调用拓扑保留视角并继续接收通信', async ({ page, browser }) => {
  test.setTimeout(75000)
  const other = await browser.newPage()
  try {
    const email = randomUUID() + '@example.test'
    const password = randomUUID()
    const next = randomUUID()
    const login = (password: string) =>
      signupWithRetry(() =>
        other.request.post('/api/auth/sign-in/email', { headers, data: { email, password } }),
      )
    expect((await register(page, { name: '会话验证', email, password })).ok()).toBe(true)
    expect((await login(password)).ok()).toBe(true)
    const space = await page.request.post('/api/spaces', { headers, data: { name: '改密测试' } })
    const path = '/api/spaces/' + (await space.json()).id
    const agent = await page.request.post(path + '/registry', {
      headers,
      data: rejectedServer('reader'),
    })
    const { id } = await agent.json()
    const call = async () => {
      const result = await page.request.post(path + '/agents/' + id + '/playground', {
        headers: { ...headers, 'A2A-Version': '1.0' },
        data: { jsonrpc: '2.0', id: randomUUID(), method: 'GetTask', params: { id: randomUUID() } },
      })
      expect((await result.json()).error.code).toBe(-32001)
    }
    await call()
    const edge = (p: Page) => p.getByRole('button', { name: /会话验证 → 论文研读助手/ })
    for (const p of [page, other]) {
      await p.goto('/workspace')
      await click(p, '调用拓扑')
      await p.getByRole('combobox', { name: '拓扑视图' }).click()
      await p.getByRole('option', { name: '协议视图' }).click()
      await expect(edge(p)).toBeVisible()
    }
    const viewport = page.locator('.react-flow__viewport')
    const view = () => viewport.evaluate((el) => el.style.transform)
    const start = await view()
    await page.getByTitle('缩小', { exact: true }).click()
    await expect.poll(view).not.toBe(start)
    const zoomed = await view()
    const dialog = await settings(page, '安全设置')
    await expect(dialog).toContainText('其他设备和浏览器将退出登录')
    const devices = dialog.getByRole('region', { name: '登录设备' })
    await expect(devices.getByRole('listitem')).toHaveCount(2)
    const url = '/api/auth/change-password'
    const submit = async (current: string) => {
      await dialog.getByLabel('当前密码').fill(current)
      await dialog.getByLabel('新密码').fill(next)
      const response = page.waitForResponse('**' + url)
      await click(page, '修改密码')
      return response
    }
    const wrong = await submit(randomUUID())
    expect(wrong.status()).toBe(400)
    expect(Object.keys(await wrong.json()).sort()).toEqual(['code', 'message'])
    await expect(dialog.getByRole('alert')).toHaveText('当前密码错误')
    await call()
    await expect(edge(other)).toHaveAccessibleName(/2 次调用/)
    const reconnected = page.waitForResponse(
      (response) => response.url().includes(path + '/canvas?') && response.ok(),
    )
    const changed = await submit(password)
    expect(await changed.json()).toEqual({ status: true })
    await expect(dialog.getByRole('status')).toHaveText('密码已修改')
    await expect(devices.getByRole('listitem')).toHaveCount(1)
    await expect(devices.getByText('当前设备')).toBeVisible()
    await click(page, '关闭设置')
    await reconnected
    await expect(other).toHaveURL(/\/login$/)
    expect((await other.request.get('/api/me')).status()).toBe(401)
    expect((await other.request.get(path + '/canvas')).status()).toBe(401)
    await call()
    await expect(edge(page)).toHaveAccessibleName(/3 次调用/)
    expect(await view()).toBe(zoomed)
    expect((await login(password)).status()).toBe(401)
    expect((await login(next)).ok()).toBe(true)
  } finally {
    await other.close()
  }
})
