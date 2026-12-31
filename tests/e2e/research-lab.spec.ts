import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { email, folder, roles } from '../../lab/roles.ts'
import { scenarios, type ScenarioName } from '../../lab/scenarios.ts'
import type { Invocation } from '@shunhua/contracts'

test.describe.configure({ retries: 0 })

async function openCanvas(page: Page, baseURL: string) {
  expect(['127.0.0.1', 'localhost']).toContain(new URL(baseURL).hostname)
  const signedIn = await page.request.post('/api/auth/sign-in/email', {
    headers: { 'X-Shunhua': 'web' },
    maxRedirects: 0,
    data: { email, password: readFileSync(folder + '/password', 'utf8').trim() },
  })
  expect(signedIn.ok()).toBe(true)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.setViewportSize({ width: 1720, height: 1040 })
  await page.goto('/workspace')
  await click('Research Lab')
  await click('调用拓扑')
  return click
}

test('真实科研任务在当前会话实时呈现委托、成果与通信记录', async ({ page, baseURL }) => {
  const key = process.env.LAB_SCENARIO as ScenarioName
  test.skip(!key || !!process.env.LAB_OBSERVE, '设置 LAB_SCENARIO 运行一次付费推理')
  test.setTimeout(360000)
  expect(Object.hasOwn(scenarios, key)).toBe(true)
  const { role, text } = scenarios[key]
  const { space, id } = JSON.parse(readFileSync(folder + '/' + role + '/config', 'utf8'))
  const click = await openCanvas(page, baseURL!)
  await click('时间快捷选择')
  await click('从现在开始观测')
  await click('选择智能体')
  await page
    .getByRole('dialog', { name: '选择智能体' })
    .getByRole('option')
    .filter({ hasText: roles[role].name })
    .click()
  await page.getByLabel('消息', { exact: true }).fill(text)
  const api = '/api/spaces/' + space
  const started = page.waitForResponse((res) =>
    res.url().endsWith(api + '/agents/' + id + '/playground'),
  )
  await click('发送')
  const root = (await started).headers()['x-shunhua-invocation-id']
  expect(root).toBeTruthy()
  console.log('入口已受理，复核原任务 · node lab/check.ts --verify', root, '--scenario', key)
  const capture = (stage: string) =>
    page.screenshot({
      path: 'lab/results/' + key + '-' + root + '-' + stage + '.png',
    })
  await expect(page.getByRole('button', { name: '当前会话' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByRole('tab', { name: '通信记录' }).click()
  const edges = page.locator('.react-flow__edge')
  let visible = 1
  await expect
    .poll(
      async () => {
        const count = await edges.count()
        if (count > visible) {
          visible = count
          await capture('live')
          console.log('当前会话实时连线', visible)
        }
        const detail = await (await page.request.get(api + '/invocations/' + root)).json()
        return detail.status
      },
      { timeout: 315000, intervals: [1500, 2500, 4000] },
    )
    .not.toBe('RUNNING')
  const records = []
  const queue = [root]
  for (const invocation of queue) {
    const record = await (await page.request.get(api + '/invocations/' + invocation)).json()
    if (!['SendMessage', 'SendStreamingMessage'].includes(record.method)) continue
    records.push(record)
    queue.push(...record.childInvocations.map((r: { id: string }) => r.id))
  }
  await capture('final')
  expect(records[0].taskState).toBe('TASK_STATE_COMPLETED')
  expect(JSON.stringify(records[0].events)).not.toContain('DSML')
  expect(visible).toBeGreaterThan(1)
  const pairs = new Set(records.map((r) => r.caller + '/' + r.targetId))
  await expect(edges).toHaveCount(pairs.size)
  await expect(page.getByText(records.length + ' 次调用', { exact: true })).toBeVisible()
  for (const node of await page.locator('.react-flow__node').all())
    await expect(node).toBeInViewport({ ratio: 0.99 })
  const feed = page.getByRole('complementary', { name: '通信记录' })
  await expect(feed.locator('h2 + span')).toHaveText(String(records.length * 2))
  await capture('final')
  const last = records.at(-1)
  const pair = last.callerName + ' → ' + last.targetName
  await page.getByRole('button', { name: pair + ' ·' }).click()
  await expect(feed).toContainText(pair)
  await expect(feed.locator('article').filter({ hasText: '正在读取' })).toHaveCount(0)
  await capture('edge')
  await click('清除筛选')
  await page.getByRole('tab', { name: '对话' }).click()
  await expect(page.getByRole('log', { name: '对话记录' })).toContainText('已完成')
  await capture('result')
  await checkMobile(page, pairs.size)
  await capture('mobile')
})

async function checkMobile(page: Page, pairs: number) {
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('separator', { name: '调整交互面板大小' })).toHaveAttribute(
    'aria-orientation',
    'horizontal',
  )
  await expect(page.locator('.react-flow__edge')).toHaveCount(pairs)
  await page.getByRole('button', { name: '折叠调用分布' }).click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(pairs)
  await page.getByTitle('适应视图', { exact: true }).first().click()
  for (const node of await page.locator('.react-flow__node').all())
    await expect(node).toBeInViewport({ ratio: 0.99 })
  await expect
    .poll(() =>
      page.locator('.react-flow__edge-path').evaluateAll(
        (paths) =>
          paths.filter((path) => {
            const frame = path.closest('.react-flow')!.getBoundingClientRect()
            const line = path.getBoundingClientRect()
            return (
              line.left >= frame.left &&
              line.right <= frame.right &&
              line.top >= frame.top &&
              line.bottom <= frame.bottom
            )
          }).length,
      ),
    )
    .toBe(pairs)
}

test('复核真实科研任务所在时段的空间调用和上下游明细', async ({ page, baseURL }) => {
  const roots = process.env.LAB_OBSERVE?.split(',') ?? []
  test.skip(!roots.length, '设置 LAB_OBSERVE 只读复核已有入口调用')
  test.setTimeout(65000)
  for (const id of roots) expect(id).toMatch(/^[a-z0-9]+$/)
  const click = await openCanvas(page, baseURL!)
  const { space } = JSON.parse(readFileSync(folder + '/report/config', 'utf8'))
  const api = '/api/spaces/' + space + '/invocations'
  const calls: Invocation[] = []
  for (const id of roots) {
    const entry = await page.request.get(api + '/' + id)
    expect(entry.ok()).toBe(true)
    const row = await entry.json()
    expect(row.finishedAt).toBeTruthy()
    calls.push(row)
  }
  const from = Math.floor(Math.min(...calls.map((r) => Date.parse(r.startedAt))) / 1000) * 1000
  const to = Math.ceil(Math.max(...calls.map((r) => Date.parse(r.finishedAt!))) / 1000) * 1000
  const query = new URLSearchParams({
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    pageSize: '100',
  })
  const records: Invocation[] = []
  for (let i = 1; ; i++) {
    query.set('page', String(i))
    const list = await page.request.get(api + '?' + query)
    expect(list.ok()).toBe(true)
    const { items, total } = await list.json()
    records.push(...items)
    if (records.length === total) break
    expect(items.length).toBeGreaterThan(0)
  }
  const rows = records.filter((r) => ['SendMessage', 'SendStreamingMessage'].includes(r.method))
  for (const id of roots) expect(rows.some((r) => r.id === id)).toBe(true)
  const local = (t: number) =>
    new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 19)
  console.log('核对时段', local(from), local(to), rows.length, '次业务调用')
  await click('时间快捷选择')
  await click('精确时间')
  await page.getByLabel('开始时间').fill(local(from))
  await page.getByLabel('结束时间').fill(local(to))
  await click('定位')
  await page.getByRole('tab', { name: '通信记录' }).click()
  const pairs = new Set(rows.map((r) => r.caller + '/' + r.targetId))
  const edges = page.locator('.react-flow__edge')
  await expect(page.getByText(rows.length + ' 次调用', { exact: true })).toBeVisible()
  await expect(edges).toHaveCount(pairs.size)
  const feed = page.getByRole('complementary', { name: '通信记录' })
  await expect(feed.locator('article time').last()).toBeVisible()
  await expect(feed).not.toContainText('正在读取')
  const capture = (stage: string) =>
    page.screenshot({
      path: 'lab/results/range-' + roots[0] + '-' + stage + '.png',
      animations: 'disabled',
    })
  await capture('desktop')
  const delegated = rows.find((r) => roots.includes(r.parentInvocationId ?? ''))
  if (delegated) {
    const pair = delegated.callerName + ' → ' + delegated.targetName
    await page.getByRole('button', { name: pair + ' ·' }).click()
    await expect(feed).toContainText(pair)
    await feed.locator('article').first().getByRole('button', { name: '详情', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '上游调用' }).click()
    await dialog.getByRole('button', { name: /下游调用/ }).click()
    const children = records.filter((r) => r.parentInvocationId === delegated.parentInvocationId)
    await expect(page.getByRole('menuitem')).toHaveCount(children.length)
    await capture('delegation')
    await page.getByRole('menuitem').first().click()
    await expect(page.getByRole('menuitem')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '上游调用' })).toBeVisible()
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page.locator('.react-flow__pane').click({ position: { x: 12, y: 120 } })
    await expect(feed.locator('h2 + span')).toHaveText(String(rows.length * 2))
  }
  await checkMobile(page, pairs.size)
  await capture('mobile')
})
