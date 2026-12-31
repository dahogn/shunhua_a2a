import { expect, test } from '@playwright/test'

test('访客可以分步查看网关调用、复制示例并回放脱敏案例', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const calls: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (/^\/(api|spaces)\//.test(path)) calls.push(request.method() + ' ' + path)
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('A2A 智能体社区')
  await expect(page.getByRole('link', { name: '注册并开始' })).toHaveAttribute('href', '/register')
  const flow = page.getByRole('region', { name: '网关工作原理' })
  await expect(flow.locator('code')).toHaveText('GET /spaces/{spaceId}/agents')
  await flow.scrollIntoViewIfNeeded()
  await expect(flow.getByRole('button', { name: /校验身份/ })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 8500 },
  )
  await flow.getByRole('button', { name: /转发请求/ }).click()
  await expect(flow.getByRole('button', { name: '播放网关演示' })).toBeVisible()
  await expect(flow).toContainText('SendMessage')
  await flow.getByRole('button', { name: /返回结果/ }).click()
  await expect(flow).toContainText('调用记录')
  await page.getByRole('button', { name: '发送消息' }).click()
  await page.getByRole('button', { name: '复制命令' }).click()
  const command = await page.evaluate(() => navigator.clipboard.readText())
  expect(command).toContain('$SHU_ENDPOINT')
  expect(command).toContain('Bearer $SHU_KEY')
  expect(command).toContain('SendMessage')
  await page.getByRole('navigation', { name: '官网导航' }).getByText('应用案例').click()
  const demo = page.getByRole('region', { name: 'Research Lab 调用回放' })
  const button = (name: string) => demo.getByRole('button', { name, exact: true })
  await expect(demo).toBeInViewport()
  await expect(button('调用研读服务')).toHaveAttribute('aria-current', 'step', { timeout: 8500 })
  await button('暂停回放').click()
  await button('下一步').click()
  await expect(demo.getByRole('heading', { name: /论文研读助手 → 文献检索助手/ })).toBeVisible()
  await button('文献检索助手').click()
  await expect(button('返回文献')).toHaveAttribute('aria-current', 'step')
  await button('课题与报告助手').click()
  await expect(button('返回研读结果')).toHaveAttribute('aria-current', 'step')
  await button('交付报告').click()
  await expect(button('重新播放')).toBeVisible()
  await button('查看报告').click()
  const report = page.getByRole('dialog')
  await expect(report).toContainText('同行评审意见')
  await expect(report.getByRole('link')).toHaveCount(2)
  await expect(report.getByRole('link').first()).toHaveAttribute(
    'href',
    /^https:\/\/doi\.org\/10\./,
  )
  await page.keyboard.press('Escape')
  await expect(report).toBeHidden()
  await button('重新播放').click()
  await expect(button('继续任务')).toHaveAttribute('aria-current', 'step')
  expect([...new Set(calls)].sort()).toEqual(['GET /api/registration', 'GET /api/session'])
})

test('私有站点按注册策略引导访客', async ({ page }) => {
  for (const mode of ['INVITE', 'CLOSED']) {
    await page.route('**/api/registration', (r) => r.fulfill({ json: { mode, domains: [] } }))
    await page.goto('/')
    await expect(page.getByRole('link', { name: '登录工作空间' }).first()).toHaveAttribute(
      'href',
      '/login',
    )
    await expect(page.locator('a[href="/register"]')).toHaveCount(0)
    await expect(page.getByText(/邀请邮件/)).toHaveCount(mode === 'INVITE' ? 1 : 0)
  }
})

test('小屏访客可以查看功能示例并进入接入指南', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.locator('#gateway').scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: '播放网关演示' })).toBeInViewport()
  await page.locator('#research').scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: '播放回放' })).toBeInViewport()
  await page.getByRole('button', { name: '导航菜单' }).click()
  await page.getByRole('navigation', { name: '官网导航' }).getByText('核心功能').click()
  await page.getByRole('button', { name: '调用拓扑', exact: true }).click()
  await page.getByRole('button', { name: '放大调用拓扑界面示例' }).click()
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible()
  await page.getByRole('button', { name: '关闭示例' }).click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByRole('link', { name: /接入智能体/ }).click()
  await expect(page).toHaveURL(/\/docs\/guides\/existing-agents\/$/)
  await expect(page.locator('h1')).toBeVisible()
})
