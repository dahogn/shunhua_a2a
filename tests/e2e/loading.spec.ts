import { expect, test } from '@playwright/test'

test('首次加载显示骨架，减少动态效果时保持静态，刷新保留结果', async ({ page }) => {
  const catalog = Promise.withResolvers<void>()
  const records = Promise.withResolvers<void>()
  const refresh = Promise.withResolvers<void>()
  const refreshing = Promise.withResolvers<void>()
  await page.route('**/api/me', (route) =>
    route.fulfill({
      json: {
        user: { id: 'viewer', name: '测试用户', email: 'viewer@example.test', role: 'USER' },
        memberships: [{ role: 'OWNER', space: { id: 'lab', name: 'Research Lab' } }],
        invitations: [],
      },
    }),
  )
  await page.route('**/api/spaces/lab/registry', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/spaces/lab/summary?*', (route) =>
    route.fulfill({
      json: { members: 1, published: 0, services: [], recent: [], calls: 0, errors: 0 },
    }),
  )
  await page.route('**/api/spaces/lab/agents?*', async (route) => {
    await catalog.promise
    await route.fulfill({ json: [] })
  })
  let first = true
  await page.route('**/api/spaces/lab/invocations?*', async (route) => {
    if (first) {
      first = false
      await records.promise
    } else {
      refreshing.resolve()
      await refresh.promise
    }
    await route.fulfill({ json: { items: [], total: 0 } })
  })
  await page.goto('/workspace')
  await page.getByRole('button', { name: '智能体', exact: true }).click()
  const busy = page.locator('main [aria-busy="true"]')
  await expect(page.getByRole('searchbox')).toBeVisible()
  await expect(busy.locator('article').first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('cards.png') })
  catalog.resolve()
  await expect(busy).toHaveCount(0)
  await page.getByRole('button', { name: '调用记录', exact: true }).click()
  await expect(page.getByRole('searchbox', { name: '搜索调用方或目标智能体' })).toBeVisible()
  const placeholder = page.locator('tbody[aria-busy="true"] td span').first()
  await expect(placeholder).toHaveCSS('animation-name', 'sh-sweep')
  await expect(page.getByText('共 0 条')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('records.png') })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(placeholder).toHaveCSS('animation-name', 'none')
  await expect(placeholder).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.screenshot({ path: test.info().outputPath('mobile.png'), animations: 'disabled' })
  records.resolve()
  const empty = page.getByText('暂无符合条件的调用')
  await expect(empty).toBeVisible()
  await page.getByRole('checkbox', { name: /自动刷新/ }).uncheck()
  await page.getByRole('button', { name: '刷新记录' }).click()
  await refreshing.promise
  await expect(empty).toBeVisible()
  await expect(busy).toHaveCount(0)
  refresh.resolve()
  await expect(page.getByRole('button', { name: '刷新记录' })).toBeEnabled()
})
