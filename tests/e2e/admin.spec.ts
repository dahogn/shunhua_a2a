import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { registerAdmin, releaseAdmin } from './admin-fixture.js'
import { register } from './signup.js'

test.skip(!!process.env.WEB_URL, '临时管理员仅用于本机开发库')
test.setTimeout(100000)
const headers = { 'X-Shunhua': 'web' }
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
async function openAdmin(p: Page) {
  await p.goto('/workspace')
  await button(p, '账户菜单').click()
  await p.getByRole('menuitem', { name: '平台管理' }).click()
  await expect(p.getByRole('heading', { name: '用户管理' })).toBeVisible()
}

test('资源交接必须在同一空间，正式离开后清退账号并保留智能体', async ({ page, browser }) => {
  const admin = await registerAdmin(page)
  const owner = await browser.newPage()
  const member = await browser.newPage()
  try {
    const email = randomUUID() + '@example.test'
    const user = (
      await (await register(owner, { email, name: '原负责人', password: randomUUID() })).json()
    ).user
    const next = (
      await (
        await register(member, {
          email: randomUUID() + '@example.test',
          name: '接任人',
          password: randomUUID(),
        })
      ).json()
    ).user
    const post = async (p: Page, url: string, data = {}) => {
      const r = await p.request.post(url, { headers, data })
      expect(r.ok(), url).toBe(true)
      return r
    }
    const space = (await (await post(owner, '/api/spaces', { name: '交接空间' })).json()).id
    const path = '/api/spaces/' + space
    const target = '/api/admin/users/' + user.id
    const agent = (await (await post(owner, path + '/registry', { name: '测量助手' })).json()).id
    await post(owner, path + '/registry/' + agent + '/key')
    await post(owner, path + '/me/key')
    const data = { email, reason: '离职' }
    expect((await page.request.delete(target, { headers, data })).status()).toBe(409)
    expect(
      (
        await page.request.post(target + '/transfer/' + space, {
          headers,
          data: { successor: next.id, ownership: true, agentIds: [agent] },
        })
      ).status(),
    ).toBe(409)
    expect((await member.request.get(target + '/successors/' + space)).status()).toBe(403)
    const invite = await (await post(owner, path + '/invitations', { email: next.email })).json()
    await post(member, path + '/invitations/' + invite.id + '/accept')
    const transfer = (id: string) => path + '/members/' + id + '/ownership'
    expect((await member.request.post(transfer(next.id), { headers })).status()).toBe(403)
    await post(owner, transfer(next.id))
    expect((await (await owner.request.get(path + '/members')).json()).role).toBe('ADMIN')
    await post(member, transfer(user.id))
    await openAdmin(page)
    await page.getByLabel('搜索用户').fill(email)
    await page.getByText(email, { exact: true }).click()
    await button(page, '交接').click()
    const successor = page.getByRole('combobox', { name: '接任成员' })
    const candidate = page.getByRole('option', {
      name: '接任人 · ' + next.email + '（管理员）',
      exact: true,
    })
    await successor.click()
    await candidate.click()
    await expect(button(page, '确认交接')).toBeEnabled()
    await button(page, '取消').click()
    await button(page, '交接').click()
    await expect(successor).toHaveText('请选择成员')
    await expect(button(page, '确认交接')).toBeDisabled()
    await successor.click()
    await candidate.click()
    await button(page, '确认交接').click()
    await expect(button(page, '正式离开')).toBeVisible()
    await button(page, '正式离开').click()
    const dialog = page.getByRole('dialog', { name: '正式离开' })
    await dialog.locator('input[name=email]').fill(email)
    await dialog.getByLabel('操作原因').fill(data.reason)
    await button(page, '确认正式离开').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect((await owner.request.get('/api/me')).status()).toBe(401)
    expect((await (await member.request.get(path + '/members')).json()).role).toBe('OWNER')
    expect((await (await member.request.get(path + '/registry')).json())[0]).toMatchObject({
      id: agent,
      managed: true,
      canReveal: false,
    })
    expect(
      (await page.request.patch(target, { headers, data: { disabled: false } })).status(),
    ).toBe(409)
    expect((await page.request.delete(target, { headers, data })).ok()).toBe(true)
    expect((await page.request.get(target)).status()).toBe(404)
    expect((await (await member.request.get(path + '/registry')).json())[0].id).toBe(agent)
  } finally {
    await releaseAdmin(admin.id)
    await owner.close()
    await member.close()
  }
})

test('CSV 用户导入、搜索与筛选导出，窄屏可查看详情', async ({ page }) => {
  const admin = await registerAdmin(page)
  try {
    await openAdmin(page)
    const email = randomUUID() + '@example.test'
    const password = randomUUID()
    await button(page, '导入').click()
    await page.getByLabel('选择 CSV 文件').setInputFiles({
      name: 'users.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`\ufeff姓名,邮箱,临时密码,部门\r\n=成员,${email},${password},产品部`),
    })
    await button(page, '确认导入 1 人').click()
    await expect(page.getByText('成功 1 条，失败 0 条。')).toBeVisible()
    await button(page, '完成').click()
    await page.getByLabel('搜索用户').fill(email)
    await expect(page.getByRole('main').getByText(admin.email)).toHaveCount(0)
    await expect(page.getByText(email, { exact: true })).toBeVisible()
    await button(page, '导出').click()
    const file = page.waitForEvent('download')
    await button(page, '下载 CSV').click()
    const csv = await readFile(await (await file).path(), 'utf8')
    expect(
      csv.includes("'=成员") &&
        csv.includes(email) &&
        !csv.includes(password) &&
        !csv.includes(admin.email),
    ).toBe(true)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByText(email, { exact: true }).click()
    await expect(page.getByRole('dialog').getByText('产品部')).toBeVisible()
    await page.getByRole('tab', { name: '操作日志' }).click()
    await expect(page.getByText('创建用户', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  } finally {
    await releaseAdmin(admin.id)
  }
})
