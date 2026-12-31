import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { registerAdmin, releaseAdmin } from './admin-fixture.js'
import { gatewaySpace } from './gateway-fixture.js'
import { register } from './signup.js'

test.use({ locale: 'en-US', actionTimeout: 6500 })

test('英文操作指南能搜索、复制和切换到对应的中文章节', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/#start')
  await page.locator('#start').getByRole('button', { name: 'Send a message', exact: true }).click()
  await page.getByRole('link', { name: 'Send a message guide' }).click()
  await expect(page).toHaveURL(/\/docs\/en\/reference\/gateway\/#send-a-message$/)
  await expect(page.getByRole('heading', { name: /^Send a message/, level: 2 })).toBeInViewport()
  await page.getByRole('button', { name: 'Search docs' }).click()
  const search = page.getByRole('searchbox')
  await search.fill('call topology')
  await expect(page.getByRole('dialog')).toContainText('Call topology and history')
  await search.press('Enter')
  await expect(page.locator('h1')).toHaveText('Call topology and history')
  await expect(page.getByRole('link', { name: 'View Markdown' })).toHaveAttribute(
    'href',
    '/docs/en/raw/platform/observe.md',
  )
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  await button(page, 'Copy Markdown').click()
  await expect.poll(clipboard).toContain('# Call topology and history')
  await button(page, 'Copy for AI').click()
  await expect.poll(clipboard).toContain('/docs/en/raw/platform/observe.md')
  expect(await clipboard()).toContain('/docs/en/llms.txt')
  await page.getByRole('link', { name: '简体中文' }).click()
  await expect(page).toHaveURL(/\/docs\/platform\/observe\/$/)
  await expect(page.locator('h1')).toHaveText('调用拓扑与调用记录')
  await page.getByRole('link', { name: '返回官网' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('英文接入引导区分 A2A 能力、调用身份和本机共享', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { base, dispose } = await gatewaySpace(page.request, 'Agent integration')
  try {
    await page.goto('/workspace')
    await button(page, 'Developer settings').click()
    await expect(page.getByText(/Already supports A2A → Call a service · Client/)).toBeVisible()
    await button(page, 'Agents').click()
    await button(page, 'Connect agent').click()
    const dialog = page.getByRole('dialog', { name: 'Connect agent' })
    await expect(dialog).toContainText('any language or framework')
    await expect(dialog).toContainText('Call topology')
    await expect(dialog.getByRole('link', { name: 'Integration guide' })).toHaveAttribute(
      'href',
      '/docs/en/guides/existing-agents/',
    )
    await button(page, 'Needs A2A support').click()
    await expect(dialog.getByRole('link', { name: 'Build an A2A client' })).toHaveAttribute(
      'href',
      '/docs/en/guides/build-client/',
    )
    await expect(dialog.getByRole('link', { name: /Python example/ })).toHaveAttribute(
      'href',
      '/docs/en/examples/python/',
    )
    await dialog.locator('summary').filter({ hasText: 'Codex' }).click()
    await dialog.getByRole('button', { name: /Copy Development task/i }).click()
    const prompt = await page.evaluate(() => navigator.clipboard.readText())
    expect(prompt).toContain('/docs/en/raw/guides/ai-integration.md')
    expect(prompt).toContain('project’s language')
    expect(prompt).not.toContain('Node.js')
    await dialog.locator('summary').filter({ hasText: 'Node.js' }).click()
    await expect(dialog.locator('pre:visible')).toContainText('node agent.mjs --lang=en')
    await button(page, 'Share a local service via Connector').click()
    await expect(dialog.getByRole('radio', { name: /Connector/ })).toBeChecked()
    await expect(dialog.getByRole('link', { name: 'Connector guide' })).toHaveAttribute(
      'href',
      '/docs/en/guides/connector/',
    )
    await button(page, 'Finish and refresh').click()
    await expect(dialog).toBeHidden()
    expect(await (await page.request.get(base + '/registry')).json()).toEqual([])

    await button(page, 'Connect agent').click()
    await button(page, 'Already supports A2A').click()
    await expect(dialog.getByRole('radio', { name: 'Direct connection' })).toBeChecked()
    const authentication = dialog.getByRole('combobox', { name: 'Server authentication' })
    await authentication.click()
    await page.getByRole('option', { name: 'Bearer Token' }).click()
    await dialog.getByLabel('Upstream Bearer token').fill('draft-token')
    await button(page, 'Use private deployment example').click()
    await expect(dialog.getByLabel('Agent Card URL')).toHaveValue(
      'http://starter:4400/.well-known/agent-card.json',
    )
    await expect(authentication).toHaveText('Anonymous access')
    await dialog.getByRole('tab', { name: /Client/ }).click()
    await expect(dialog.getByRole('link', { name: 'Client integration guide' })).toHaveAttribute(
      'href',
      '/docs/en/guides/connect-client/',
    )
    await expect(dialog).toContainText('send A2A requests')
    await dialog.getByLabel('Agent name').fill('Order coordinator')
    await button(page, 'Create Client').click()
    await expect(page.getByText(/Created a caller identity for/)).toBeVisible()
    await expect(page.getByRole('article')).not.toContainText('Server')
  } finally {
    await dispose()
  }
})

async function switchTo(page: Page, target: 'en' | 'zh-CN') {
  const english = target === 'en'
  await button(page, english ? '切换语言' : 'Change language').click()
  await page.getByRole('menuitemradio', { name: english ? 'English' : '简体中文' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', target)
  await expect(page.getByRole('menu')).toHaveCount(0)
}

test('管理台导入时接受中英文表头，导出按当前语言生成', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '临时管理员仅用于本机开发库')
  test.setTimeout(60000)
  const admin = await registerAdmin(page)
  try {
    await page.goto('/workspace')
    await button(page, 'Account menu').click()
    await page.getByRole('menuitem', { name: 'Platform admin' }).click()
    await expect(page.getByRole('heading', { name: 'Users', exact: true })).toBeVisible()
    await button(page, 'Import').click()
    const file = page.getByLabel('Choose CSV file')
    for (const columns of ['Name,Email,Temporary password,Department', '姓名,邮箱,临时密码,部门']) {
      await file.setInputFiles({
        name: 'users.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          `\ufeff${columns}\r\n测试,${randomUUID()}@example.test,${randomUUID()},R&D`,
        ),
      })
      await expect(button(page, 'Import 1 user')).toBeEnabled()
    }
    await button(page, 'Cancel').click()
    await page.getByLabel('Search users').fill(admin.email)
    await expect(page.getByRole('main').getByText(admin.email, { exact: true })).toBeVisible()
    await expect(page.getByRole('rowgroup').last().getByRole('row')).toHaveCount(1)
    await button(page, 'Export').click()
    const download = page.waitForEvent('download')
    await button(page, 'Download CSV').click()
    const csv = await readFile(await (await download).path(), 'utf8')
    expect(csv.startsWith('\ufeffName,Email,')).toBe(true)
    expect(csv.includes(admin.email) && csv.includes('临时平台管理员')).toBe(true)
    expect(csv.includes(admin.password)).toBe(false)
    await button(page, 'Audit log').click()
    await expect(page.getByText('Exported users').first()).toBeVisible()
    await expect(page.getByText('1 user', { exact: true }).first()).toBeVisible()
    await switchTo(page, 'zh-CN')
    await expect(page.getByText('导出用户').first()).toBeVisible()
    await expect(page.getByText('共 1 人', { exact: true }).first()).toBeVisible()
  } finally {
    await releaseAdmin(admin.id)
  }
})

test('英文官网可以查看目录和调用拓扑的示例图', async ({ page }) => {
  await page.goto('/#features')
  async function checkPreview(name: string) {
    const image = button(page, 'Enlarge ' + name + ' preview').locator('img')
    await image.scrollIntoViewIfNeeded()
    await image.evaluate((img) => (img as HTMLImageElement).decode())
  }
  await checkPreview('Agent directory')
  await button(page, 'Call topology').click()
  await checkPreview('Call topology')
})

test('中英文官网跳转到应用案例，切换语言后保留选中的回放步骤', async ({ page }) => {
  await page.goto('/')
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Case study' })
    .click()
  const replay = page.getByRole('region', { name: 'Research Lab call replay' })
  await expect(replay).toBeInViewport()
  await replay.getByRole('button', { name: 'Request a paper review' }).click()
  await switchTo(page, 'zh-CN')
  await expect(button(page, '调用研读服务')).toHaveAttribute('aria-current', 'step')
  await switchTo(page, 'en')
  await expect(button(page, 'Request a paper review')).toHaveAttribute('aria-current', 'step')
  await expect(replay.getByRole('link')).toHaveAttribute('href', '/docs/en/examples/research-lab/')
})

test('首次用键盘打开语言菜单，焦点进入选项并在关闭时回到按钮', async ({ page }) => {
  await page.goto('/login')
  const trigger = button(page, 'Change language')
  await trigger.press('ArrowDown')
  await expect(page.getByRole('menuitemradio').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.press('Enter')
  await page.keyboard.press('End')
  await expect(page.getByRole('menuitemradio', { name: 'English' })).toBeFocused()
})

test('访客首选语言、表单和报错可切换，刷新后沿用本机设置', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle('Shunhua · A2A Agent Community')
  await expect(
    page.getByRole('navigation', { name: 'Main navigation' }).getByText('Docs'),
  ).toHaveAttribute('href', '/docs/en/')
  await page.getByRole('link', { name: 'Sign in', exact: true }).click()
  const email = randomUUID() + '@example.test'
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.locator('#password').fill(randomUUID())
  await button(page, 'Sign in').click()
  await expect(page.getByRole('alert')).toHaveText('Incorrect email or password')
  await switchTo(page, 'zh-CN')
  await expect(page.getByRole('alert')).toHaveText('邮箱或密码错误')
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue(email)
  await page.reload()
  await expect(page.getByRole('heading', { name: '欢迎回来' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await switchTo(page, 'en')
  await page.goto('/status')
  await expect(page.getByRole('status')).toContainText('All services operational')
})

test('工作空间按请求语言提示错误，切换时保留页签、中文名称与草稿', async ({ page }) => {
  const headers = { 'X-Shunhua': 'web' }
  const result = await register(page, {
    name: '系统测试',
    email: randomUUID() + '@example.test',
    password: randomUUID(),
  })
  expect(result.ok()).toBe(true)
  for (const [language, expected] of [
    ['en-US', 'Enter a single-line space name'],
    ['zh-CN', '请输入 1 至 64 个字符的单行空间名称'],
  ]) {
    const response = await page.request.post('/api/spaces', {
      headers: { ...headers, 'Accept-Language': language },
      data: { name: '' },
    })
    expect(response.status()).toBe(400)
    expect((await response.json()).message).toContain(expected)
  }
  const data = { name: '研究空间' }
  const response = await page.request.post('/api/spaces', { headers, data })
  expect(response.ok()).toBe(true)
  const path = '/api/spaces/' + (await response.json()).id
  try {
    await page.goto('/workspace')
    await expect(page.getByRole('heading', { name: data.name, exact: true })).toBeVisible()
    await button(page, 'Call topology').click()
    const draft = '任务与输入保持原文 {{test}}'
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill(draft)
    await switchTo(page, 'zh-CN')
    await expect(button(page, '调用拓扑')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('textbox', { name: '消息', exact: true })).toHaveValue(draft)
    await switchTo(page, 'en')
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue(draft)
    await button(page, 'Call history').click()
    await expect(page.getByRole('heading', { name: 'Call history' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Caller' })).toBeAttached()
    await expect(page.getByText('No matching calls')).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'Space navigation' })
    await expect(nav).toBeVisible()
    expect(
      await nav
        .getByRole('button')
        .evaluateAll(
          (nodes) => nodes.length > 0 && nodes.every((el) => el.scrollWidth <= el.clientWidth + 5),
        ),
    ).toBe(true)
    await switchTo(page, 'zh-CN')
    await expect(page.getByRole('columnheader', { name: '调用方' })).toBeAttached()
  } finally {
    await page.request.delete(path, { headers, data })
  }
})
