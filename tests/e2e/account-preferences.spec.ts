import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { register, signupWithRetry } from './signup.js'

const headers = { 'X-Shunhua': 'web' }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function open(page: Page) {
  await button(page, '账户菜单').click()
  await page.getByRole('menuitem', { name: '设置', exact: true }).click()
  return page.getByRole('dialog', { name: '设置', exact: true })
}

test('设置与顶部的语言同步，默认空间和页面只在进入时使用，失效的选择自动回退', async ({ page }) => {
  test.setTimeout(60000)
  const registration = await register(page, {
    name: '偏好测试',
    email: randomUUID() + '@example.test',
    password: randomUUID(),
  })
  expect(registration.ok()).toBe(true)
  await page.goto('/workspace')
  const dialog = await open(page)
  const space = dialog.getByRole('combobox', { name: '默认工作空间' })
  const start = dialog.getByRole('combobox', { name: '默认进入页面' })
  const language = dialog.getByRole('combobox', { name: '界面语言' })
  await expect(space).toBeDisabled()
  await expect(space).toHaveText('尚未加入空间')
  await expect(language).toHaveText('跟随系统')
  await language.click()
  await page.getByRole('option', { name: '简体中文', exact: true }).click()
  await expect(language).toHaveText('简体中文')
  await language.click()
  await page.getByRole('option', { name: 'English', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Language' })).toHaveText('English')
  await button(page, 'Close settings').click()
  await page.reload()
  await button(page, 'Change language').click()
  await expect(page.getByRole('menuitemradio', { name: 'English' })).toBeChecked()
  await page.getByRole('menuitemradio', { name: 'System' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')

  const create = async (name: string) => {
    const result = await page.request.post('/api/spaces', { headers, data: { name } })
    expect(result.ok()).toBe(true)
    return (await result.json()).id as string
  }
  const first = await create('文档组')
  await create('分析组')
  await page.reload()
  await button(page, '分析组').click()
  await expect(button(page, '分析组')).toHaveAttribute('aria-current', 'page')
  await page.reload()
  await expect(button(page, '分析组')).toHaveAttribute('aria-current', 'page')
  await open(page)
  await expect(language).toHaveText('跟随系统')
  await expect(space).toHaveText('上次访问的空间')
  await space.click()
  await page.getByRole('option', { name: '文档组', exact: true }).click()
  await start.click()
  await page.getByRole('option', { name: '调用记录', exact: true }).click()
  await button(page, '关闭设置').click()
  await expect(button(page, '分析组')).toHaveAttribute('aria-current', 'page')
  await expect(button(page, '空间概览')).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(button(page, '文档组')).toHaveAttribute('aria-current', 'page')
  await expect(button(page, '调用记录')).toHaveAttribute('aria-pressed', 'true')

  await button(page, '分析组').click()
  const removed = await page.request.delete('/api/spaces/' + first, {
    headers,
    data: { name: '文档组' },
  })
  expect(removed.ok()).toBe(true)
  await page.reload()
  await expect(button(page, '分析组')).toHaveAttribute('aria-current', 'page')
  await expect(button(page, '调用记录')).toHaveAttribute('aria-pressed', 'true')
  await open(page)
  await expect(space).toHaveText('上次访问的空间')
  await expect(start).toHaveText('调用记录')

  const duplicate = await create('分析组')
  await page.reload()
  await open(page)
  await space.click()
  const options = page.getByRole('option')
  await expect(options).toHaveCount(3)
  expect(new Set(await options.allTextContents()).size).toBe(3)
  const label = duplicate.slice(-6) + ' · 分析组'
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(space).toHaveText(label)
  await space.click()
  await page.getByRole('option', { name: '上次访问的空间', exact: true }).click()
  await expect(space).toHaveText('上次访问的空间')
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    }
  })
  await start.click()
  await page.getByRole('option', { name: '智能体', exact: true }).click()
  await expect(start).toHaveText('调用记录')
  await expect(dialog.getByRole('alert')).toContainText('未能保存偏好')
})

test('登录设备区分本人和其他浏览器，取消确认保留设置，可单独或批量退出', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(60000)
  const other = await browser.newPage()
  const credentials = { email: randomUUID() + '@example.test', password: randomUUID() }
  const login = (password: string) =>
    signupWithRetry(() =>
      other.request.post('/api/auth/sign-in/email', {
        headers: { ...headers, Origin: new URL(baseURL!).origin },
        data: { ...credentials, password },
      }),
    )
  try {
    expect((await register(page, { name: '登录测试', ...credentials })).ok()).toBe(true)
    expect((await login(randomUUID())).status()).toBe(401)
    expect((await login(credentials.password)).status()).toBe(200)
    await page.goto('/workspace')
    const dialog = await open(page)
    const security = dialog.getByRole('tab', { name: '安全设置' })
    await security.click()
    const devices = dialog.getByRole('region', { name: '登录设备' })
    const records = dialog.getByRole('region', { name: '最近登录记录' })
    await expect(devices.getByRole('listitem')).toHaveCount(2)
    await expect(devices.getByText('当前设备')).toBeVisible()
    await expect(records.getByText('登录成功')).toHaveCount(2)
    await expect(records.getByText('登录失败')).toHaveCount(1)
    const single = devices.getByRole('button', { name: '退出此设备' })
    await single.click()
    const confirm = page.getByRole('dialog', { name: '退出此设备', exact: true })
    await confirm.getByRole('button', { name: '取消' }).click()
    await expect(single).toBeFocused()
    await single.click()
    await confirm.getByRole('button', { name: '确认退出登录' }).click()
    await expect(devices.getByRole('listitem')).toHaveCount(1)
    expect((await other.request.get('/api/me')).status()).toBe(401)

    expect((await login(credentials.password)).status()).toBe(200)
    await dialog.getByRole('tab', { name: '通用设置' }).click()
    await security.click()
    await devices.getByRole('button', { name: '退出其他设备' }).click()
    await button(page, '确认退出登录').click()
    await expect(devices.getByRole('listitem')).toHaveCount(1)
    await expect(devices.getByText('当前设备')).toBeVisible()
    await expect(records.getByRole('listitem')).toHaveCount(4)
    expect((await other.request.get('/api/me')).status()).toBe(401)
    expect((await page.request.get('/api/me')).status()).toBe(200)
  } finally {
    await other.close()
  }
})
