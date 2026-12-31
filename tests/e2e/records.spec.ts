import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { register } from './signup.js'
import { rejectedServer } from './card-source.js'
import { canvas } from './gateway-fixture.js'
import type { CanvasUpdate } from '../../packages/contracts/src/index.js'

test('全量分页、筛选排序与抽屉保留历史页', async ({ page, baseURL }) => {
  test.setTimeout(90000)
  const name = '分页测试'
  const headers = { 'X-Shunhua': 'web' }
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post('/api/' + path, { headers, data })
    expect(res.ok()).toBeTruthy()
    return res.json()
  }
  expect(
    (
      await register(page, { email: randomUUID() + '@example.test', password: randomUUID(), name })
    ).ok(),
  ).toBeTruthy()
  const { id: space } = await post('spaces', { name: '观测验收' })
  const base = 'spaces/' + space
  const { id } = await post(base + '/registry', rejectedServer('reader'))
  const call = async (i: number) => {
    const response = await page.request.post('/api/' + base + '/agents/' + id + '/playground', {
      headers: { ...headers, 'A2A-Version': '1.0' },
      data: {
        jsonrpc: '2.0',
        id: i,
        method: i === 0 ? 'CancelTask' : 'GetTask',
        params: { id: randomUUID() },
      },
    })
    expect((await response.json()).error.code).toBe(-32001)
  }
  await call(0)
  const boundary = new Date().toISOString()
  for (let i = 1; i <= 105; i += 5)
    await Promise.all(Array.from({ length: 5 }, (_, j) => call(i + j)))
  const records = '/api/' + base + '/invocations'
  const list = async (params: Record<string, string | number> = {}) =>
    (await page.request.get(records, { params })).json()
  const first = await list({ pageSize: 100 })
  const second = await list({ page: 2, pageSize: 100 })
  expect(second.total).toBe(106)
  expect(second.items).toHaveLength(6)
  expect(new Set([...first.items, ...second.items].map((r) => r.id)).size).toBe(106)
  const oldest = second.items.at(-1)
  const stream = await canvas(
    page.request,
    baseURL + '/api/' + base + '/canvas?from=' + oldest.startedAt,
  )
  try {
    const next = async (): Promise<CanvasUpdate> => JSON.parse((await stream.next()).value!.data)
    const head = await next()
    expect(head).toMatchObject({ snapshot: true, more: true })
    expect(head.calls).toHaveLength(100)
    const tail = await next()
    expect(tail).toMatchObject({ snapshot: false, more: false })
    expect([...head.calls, ...tail.calls].map((call) => call.id)).toEqual(
      [...first.items, ...second.items].reverse().map((call) => call.id),
    )
  } finally {
    await stream.return()
  }
  expect(await list({ q: '研读', status: 'ERROR', method: 'CancelTask' })).toMatchObject({
    total: 1,
    items: [oldest],
  })
  expect((await list({ order: 'asc', q: name })).items[0]).toEqual(oldest)
  expect((await list({ q: '%' })).total).toBe(0)
  expect((await list({ status: 'OK' })).total).toBe(0)
  expect((await list({ to: boundary })).total).toBe(1)
  const durations = (await list({ sort: 'durationMs', pageSize: 100 })).items.map(
    (r: { durationMs: number }) => r.durationMs,
  )
  expect(durations).toEqual([...durations].sort((a, b) => b - a))
  expect((await page.request.get(records + '?pageSize=101')).status()).toBe(400)
  await page.goto('/workspace')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const summary = await (
    await page.request.get('/api/' + base + '/summary?from=' + boundary)
  ).json()
  expect(summary).toMatchObject({ members: 1, published: 1, calls: 105, errors: 105 })
  expect(summary.recent).toEqual(first.items.slice(0, 5))
  await expect(page.getByRole('heading', { name: '最近调用' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('active-space.png') })
  await page
    .getByRole('button', { name: /GetTask/ })
    .first()
    .click()
  await page.getByRole('tab', { name: '调用信息' }).click()
  await expect(page.getByRole('dialog')).toContainText(first.items[0].id)
  await page.keyboard.press('Escape')
  await click('调用记录')
  await expect(page.getByText('共 106 条')).toBeVisible()
  await page.getByRole('combobox', { name: '每页条数' }).click()
  await page.getByRole('option', { name: '50' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(50)
  await click('末页')
  await expect(page.locator('tbody tr')).toHaveCount(6)
  await expect(page.getByText(/自动刷新.*已暂停/)).toBeVisible()
  await page.getByText('CancelTask').click()
  const drawer = page.getByRole('dialog')
  await drawer.getByRole('tab', { name: '调用信息' }).click()
  await expect(drawer).toContainText(oldest.id)
  await page.keyboard.press('Escape')
  await expect(page.locator('tbody tr')).toHaveCount(6)
  await page.getByRole('checkbox', { name: /自动刷新/ }).uncheck()
  const refresh = page.waitForResponse('**' + records + '?*')
  await click('刷新记录')
  expect((await refresh).ok()).toBe(true)
  await expect(page.getByRole('checkbox', { name: /自动刷新/ })).not.toBeChecked()
  await click('操作')
  await page.getByRole('menuitemradio', { name: 'CancelTask' }).click()
  await expect(page.getByText('共 1 条')).toBeVisible()
  await page.getByRole('searchbox').fill('不存在')
  await expect(page.getByText('共 0 条')).toBeVisible()
  await click('重置')
  await expect(page.getByText('共 106 条')).toBeVisible()
  await click('耗时')
  await page.getByRole('menuitem', { name: '降序' }).click()
  await expect(page.locator('tbody tr').first().locator('td').last()).toHaveText(
    durations[0] + ' ms',
  )
  await page.locator('tbody tr').first().click()
  await click('在调用拓扑中定位')
  await expect(page.getByRole('combobox', { name: '拓扑视图' })).toHaveText('协议视图')
  const panel = page.getByRole('complementary', { name: '通信记录' })
  await expect(panel.getByText('定位的调用')).toBeVisible()
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  await click('清除筛选')
  const edge = page.getByRole('button', { name: /分页测试 → 论文研读助手/ })
  await expect(edge).toHaveAccessibleName(/106 次调用/)
  const viewport = page.locator('.react-flow__viewport')
  const transform = await viewport.evaluate((el) => el.style.transform)
  await Promise.all([call(107), call(108)])
  await expect(edge).toHaveAccessibleName(/108 次调用/)
  await expect(page.locator('[data-direction="request"]')).toHaveCount(2)
  await expect(page.locator('[data-direction="response"]')).toHaveCount(2)
  expect(await viewport.evaluate((el) => el.style.transform)).toBe(transform)
  await edge.click()
  await panel
    .locator('article')
    .filter({ hasText: 'GetTask' })
    .first()
    .getByRole('button', { name: '详情', exact: true })
    .click()
  await drawer.getByRole('tab', { name: /协议/ }).click()
  await expect(drawer).toContainText('jsonrpc')
  await page.keyboard.press('Escape')
  await click('清除筛选')
  await page.locator('.react-flow__node').filter({ hasText: '论文研读助手' }).click()
  await expect(panel).toContainText('通信记录216')
  await expect(panel.getByText('GetTask').first()).toBeVisible()
  await click('清除筛选')
  await page.context().setOffline(true)
  await expect(page.getByText('正在重连')).toBeVisible({ timeout: 7000 })
  await call(109)
  await page.context().setOffline(false)
  await expect(edge).toHaveAccessibleName(/109 次调用/)
  await expect(page.locator('[data-direction]')).toHaveCount(0)
  expect(await viewport.evaluate((el) => el.style.transform)).toBe(transform)
  const local = (iso: string) =>
    page.evaluate((value) => {
      const d = new Date(value)
      return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, -1)
    }, iso)
  await click('时间快捷选择')
  await click('精确时间')
  await page.getByLabel('开始时间').fill(await local(oldest.startedAt))
  await page.getByLabel('结束时间').fill(await local(boundary))
  await click('定位')
  await expect(edge).toHaveAccessibleName(/1 次调用 · 1 次异常/)
  await call(110)
  await edge.click()
  await expect(panel).toContainText('通信记录2')
  await panel
    .locator('article')
    .filter({ hasText: 'CancelTask' })
    .getByRole('button', { name: '详情', exact: true })
    .click()
  await drawer.getByRole('tab', { name: '调用信息' }).click()
  await expect(drawer).toContainText(oldest.id)
  await page.keyboard.press('Escape')
  await click('清除筛选')
  await click('时间快捷选择')
  await click('从现在开始观测')
  await expect(page.getByText('0 次调用', { exact: true })).toBeVisible()
  await expect(page.locator('.react-flow__node')).toHaveCount(0)
  await call(111)
  await expect(edge).toHaveAccessibleName(/1 次调用 · 1 次异常/)
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  // 缩小至初始订阅之外，分布读取历史摘要，直到单击才读取相应事件。
  const chart = page.getByLabel('调用密度', { exact: true })
  const slider = page.getByRole('slider', { name: '播放时刻' })
  const viewStart = async () => Number(await slider.getAttribute('min'))
  const rect = (await chart.boundingBox())!
  const y = rect.y + rect.height / 2
  await page.mouse.move(rect.x + rect.width - 2, y)
  for (let i = 0; i < 10 && (await viewStart()) > Date.parse(oldest.startedAt); i++) {
    const before = await viewStart()
    await page.mouse.wheel(0, 400)
    await expect.poll(viewStart).toBeLessThan(before)
  }
  expect(await viewStart()).toBeLessThanOrEqual(Date.parse(oldest.startedAt))
  await expect(page.getByLabel('统计间隔')).toContainText('每格')
  await expect(edge).toHaveAccessibleName(/1 次调用 · 1 次异常/)
  const a = await viewStart()
  const span = Number(await slider.getAttribute('max')) - a
  const at = (Date.parse(first.items[0].startedAt) + Date.parse(oldest.startedAt)) / 2
  await page.mouse.click(rect.x + ((at - a) / span) * rect.width, y)
  await expect.poll(() => slider.inputValue().then(Number)).toBeLessThan(at + span * 0.01)
  const played = await list({ to: new Date(Number(await slider.inputValue()) + 1).toISOString() })
  expect(played.total).toBeGreaterThan(1)
  await expect(edge).toHaveAccessibleName(new RegExp(played.total + ' 次调用'))
  await click('回到实时')
  await expect(edge).toHaveAccessibleName(/1 次调用 · 1 次异常/)
  await page.request.delete('/api/' + base + '/registry/' + id, { headers })
})
