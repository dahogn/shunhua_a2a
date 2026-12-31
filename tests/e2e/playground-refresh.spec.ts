import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 1440, height: 900 } })

test('桌面试用在后台刷新中断时保留草稿，恢复只读取数据，撤权后清空', async ({ page }) => {
  const service = {
    id: 'reader',
    name: '论文研读助手',
    description: '阅读论文摘要，提取关键结论。',
    version: '1.0',
    manager: '陈欣',
    skills: ['摘要研读'],
    tags: ['文献'],
    health: { status: '未知' },
    defaultInputModes: ['text/plain', 'application/octet-stream'],
    defaultOutputModes: ['text/plain'],
    gatewayCardUrl: 'https://gateway.example.test/reader',
    canInvoke: true,
  }
  const space = '/api/spaces/lab'
  const target = space + '/agents/reader'
  const history = target + '/playground/conversations'
  const watched = ['/api/me', space + '/registry', space + '/agents', target, history]
  const failures = new Set<string>()
  const writes: string[] = []
  let phase = 'ready'
  let expiry: string | null = null
  await page.clock.install()
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() !== 'GET') {
      writes.push(path)
      return route.abort()
    }
    if (phase === 'offline' && watched.includes(path)) {
      failures.add(path)
      return path === space + '/agents' ? route.abort() : route.fulfill({ status: 503 })
    }
    if (phase === 'denied' && path === target) return route.fulfill({ status: 403 })
    if (phase === 'pageDenied' && path === history && new URL(route.request().url()).search)
      return route.fulfill({ status: 403 })
    if (phase === 'retry' && path === target) return route.fulfill({ status: 503 })
    if (phase === 'expired' && path === '/api/me') return route.fulfill({ status: 401 })
    if (path === '/api/me')
      return route.fulfill({
        json: {
          user: { id: 'viewer', name: '王敏', email: 'viewer@example.test', role: 'USER' },
          memberships: [{ role: 'MEMBER', space: { id: 'lab', name: '文献协作组' } }],
          invitations: [],
        },
      })
    if (path === space + '/summary')
      return route.fulfill({
        json: { members: 2, published: 1, services: [service], recent: [], errors: 0, calls: 0 },
      })
    if (path === space + '/registry') return route.fulfill({ json: [] })
    if (path === space + '/agents') return route.fulfill({ json: [service] })
    if (path === target)
      return route.fulfill({
        json: {
          ...service,
          upstreamVersion: '1.0',
          canReadBody: true,
          card: {
            ...service,
            capabilities: {},
            skills: [],
            supportedInterfaces: [
              { protocolVersion: '1.0', protocolBinding: 'JSONRPC', url: service.gatewayCardUrl },
            ],
          },
          forms: [],
        },
      })
    if (path === history) {
      const date = new Date().toISOString()
      const item = {
        createdAt: date,
        updatedAt: date,
        titleState: 'available',
        titleExpiresAt: null,
      }
      return route.fulfill({
        json: {
          items: [
            { ...item, id: 'one', title: '摘要核对', execution: 'idle' },
            {
              ...item,
              id: 'two',
              title: '资料检索',
              execution: expiry ? 'idle' : 'running',
              titleExpiresAt: expiry,
            },
          ],
          next: 'older',
        },
      })
    }
    if (path === history + '/one')
      return route.fulfill({ json: { id: 'one', execution: 'idle', invocations: [], next: null } })
    return route.abort()
  })
  await page.goto('/workspace')
  await page.getByRole('button', { name: '智能体', exact: true }).click()
  await page.getByRole('button', { name: '在线体验' }).click()
  const dialog = page.getByRole('dialog')
  const input = dialog.getByLabel('消息', { exact: true })
  const send = dialog.getByRole('button', { name: '发送', exact: true })
  const delayed = dialog.getByText('刷新失败，正在重连…')
  const draft = '请核对附件中列出的结论。'
  const attachment = dialog.getByText('abstract.txt', { exact: true })
  await input.fill(draft)
  await dialog.getByLabel('选择文件').setInputFiles({
    name: 'abstract.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('摘要'),
  })
  await expect(send).toBeEnabled()
  await expect(attachment).toBeVisible()

  await page.context().setOffline(true)
  await expect(send).toBeDisabled()
  await expect(input).toHaveValue(draft)
  await page.context().setOffline(false)
  await expect(send).toBeEnabled()

  phase = 'offline'
  await page.clock.fastForward(16000)
  await expect.poll(() => failures.size).toBe(watched.length)
  await expect(delayed).toBeVisible()
  // 连续第二次失败也要保留。断连期间回车不能发送。
  await page.clock.fastForward(16000)
  await expect(send).toBeDisabled()
  await input.press('Enter')
  await expect(input).toHaveValue(draft)
  await expect(attachment).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('offline.png'), animations: 'disabled' })

  phase = 'ready'
  await page.clock.fastForward(16000)
  await expect(delayed).toBeHidden()
  await expect(send).toBeEnabled()
  await expect(input).toHaveValue(draft)
  await expect(attachment).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('recovered.png'), animations: 'disabled' })
  expect(writes).toEqual([])

  phase = 'denied'
  await page.clock.fastForward(16000)
  await expect(dialog.getByText('没有操作权限')).toBeVisible()
  await expect(input).toHaveCount(0)
  phase = 'retry'
  await page.clock.fastForward(16000)
  await expect(dialog.getByText('请求失败，请稍后重试')).toBeVisible()
  await expect(input).toHaveCount(0)
  phase = 'ready'
  expiry = await page.evaluate(() => new Date(Date.now() + 60000).toISOString())
  await page.clock.fastForward(16000)
  await expect(input).toHaveValue('')
  await expect(attachment).toHaveCount(0)
  // 翻页遭拒后，即使后台清理了到期的标题，也不能恢复旧会话。
  await expect(dialog.getByText('资料检索', { exact: true })).toBeVisible()
  phase = 'pageDenied'
  await dialog.getByRole('button', { name: '更多对话' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('无法加载历史会话')
  await page.clock.fastForward(61000)
  await expect(dialog.getByRole('alert')).toHaveText('无法加载历史会话')
  await expect(input).toHaveCount(0)
  phase = 'ready'
  await dialog.getByRole('button', { name: '重试', exact: true }).click()
  await input.fill(draft)
  phase = 'expired'
  await page.clock.fastForward(16000)
  await expect(page).toHaveURL(/\/login/)
  await expect(input).toHaveCount(0)
})
