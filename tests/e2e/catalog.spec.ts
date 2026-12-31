import { expect, test } from '@playwright/test'

test('目录按服务、负责人和真实标签筛选，管理员可管理其他成员的智能体', async ({ page }) => {
  const services = [
    {
      id: 'reader',
      name: '论文研读助手',
      description: '阅读论文摘要，列出关键结论、适用范围和需要进一步验证的证据。',
      skills: ['提取研究结论', '定位证据'],
      tags: ['文献', '科研', '摘要'],
      manager: '许宁',
      client: true,
    },
    {
      id: 'search',
      name: '学术检索',
      description: '查询开放文献索引，返回可复核的题名、作者、出处和 DOI。',
      skills: ['检索题录'],
      tags: ['检索', '文献检索'],
      manager: '陈欣',
      client: false,
    },
  ].map((agent) => ({
    ...agent,
    provider: '图书馆',
    version: '1.0',
    health: { status: '未知', card: null, rpc: null, checkedAt: null, lastCall: null },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain', 'application/json'],
    gatewayCardUrl: 'https://gateway.example.test/' + agent.id,
  }))
  const client = {
    id: 'client',
    name: '订阅机器人',
    description: '每周汇总最新论文。',
    tags: [],
    skills: [],
    manager: '陈欣',
    managed: true,
    client: true,
  }
  const registry = [
    client,
    ...services.map((agent) => ({
      ...agent,
      managed: agent.id === 'search',
      cardUrl: 'https://service.example.test/' + agent.id,
    })),
    {
      ...services[0],
      id: 'disabled',
      name: '历史文献整理',
      cardUrl: 'https://service.example.test/disabled',
      description: '按年代归档文献记录并生成索引。',
      skills: ['档案整理'],
      gatewayCardUrl: undefined,
      disabled: true,
      managed: false,
      tags: ['文献', '档案'],
    },
  ]
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/me')
      return route.fulfill({
        json: {
          user: { id: 'viewer', name: '陈欣', email: 'viewer@example.test', role: 'USER' },
          memberships: [{ role: 'ADMIN', space: { id: 'lab', name: '科研协作组' } }],
          invitations: [],
        },
      })
    if (url.pathname === '/api/spaces/lab/summary')
      return route.fulfill({
        json: { members: 2, published: services.length, services, calls: 0, errors: 0, recent: [] },
      })
    if (url.pathname === '/api/spaces/lab/registry') return route.fulfill({ json: registry })
    if (url.pathname === '/api/spaces/lab/agents')
      return route.fulfill({ json: url.searchParams.get('q') ? [] : services })
    return route.abort()
  })
  await page.goto('/workspace')
  await page.getByRole('button', { name: '智能体', exact: true }).click()
  const cards = page.getByRole('article')
  await expect(cards).toHaveCount(4)
  await expect(cards.first()).toContainText('负责人 许宁')
  await expect(cards.first().getByText('定位证据', { exact: true })).toBeVisible()
  await expect(cards.first().getByRole('button', { name: '管理' })).toBeVisible()
  await expect(cards.getByRole('button', { name: '在线体验' })).toHaveCount(2)
  await page.screenshot({
    path: test.info().outputPath('catalog.png'),
    animations: 'disabled',
    fullPage: true,
  })
  await page.setViewportSize({ width: 320, height: 800 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.screenshot({ path: test.info().outputPath('mobile.png'), animations: 'disabled' })
  const tag = cards.first().getByRole('button', { name: '#文献', exact: true })
  for (const item of [
    page.locator('html'),
    page.getByRole('search'),
    tag,
    ...(await cards.all()),
  ]) {
    expect(await item.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await tag.click()
  await expect(cards).toHaveCount(2)
  await expect(cards.last()).toContainText('智能体已停用')
  const selector = page.getByRole('combobox', { name: '技能标签' })
  await expect(selector).toHaveText('文献')
  await tag.click()
  await expect(cards).toHaveCount(4)
  await selector.click()
  await page.getByRole('option', { name: '摘要', exact: true }).click()
  await expect(cards.first().getByRole('button', { name: '#摘要' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await selector.click()
  await page.getByRole('option', { name: '文献', exact: true }).click()
  const scope = page.getByRole('radio', { name: '全部' })
  await scope.focus()
  await scope.press('ArrowRight')
  await expect(page.getByRole('radio', { name: '可试用' })).toBeChecked()
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('论文研读助手')
  await selector.click()
  await page.getByRole('option', { name: '检索', exact: true }).click()
  await expect(cards.first()).toContainText('学术检索')
  await selector.click()
  await page.getByRole('option', { name: '全部标签', exact: true }).click()
  await page.getByRole('search').getByText('我负责').click()
  await expect(cards).toHaveCount(2)
  await expect(cards.first()).toContainText('学术检索')
  await expect(cards.last()).toContainText('订阅机器人')
  await page.getByRole('searchbox', { name: '搜索智能体' }).fill('订阅')
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('仅作为调用身份')
  await page.getByRole('radio', { name: '我负责' }).press('ArrowLeft')
  await expect(page.getByText('未找到匹配的智能体')).toBeVisible()
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(cards).toHaveCount(4)
  await expect(scope).toBeChecked()
})
