import { expect, test } from '@playwright/test'

test('浏览器通过 API 查询数据库并可重新检查', async ({ page }) => {
  await page.goto('/status')
  await expect(page.getByRole('status')).toHaveText('所有服务运行正常')
  const check = page.waitForResponse('**/api/health')
  await page.getByRole('button', { name: '重新检查' }).click()
  expect(await (await check).json()).toEqual({ database: 'connected' })
})
