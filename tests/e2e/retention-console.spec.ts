import { test, expect } from '@playwright/test'
import { gatewaySpace } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'

test('控制台到期后隐藏已打开的正文，切至元数据仍能实时收发并核对历史状态', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 Server 放行受控服务')
  test.setTimeout(60000)
  const { request } = page
  const { base, post, dispose } = await gatewaySpace(request, '协作研究组')
  const { rpc, token, server, received } = await protocolAgent(5232)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const headers = { 'X-Shunhua': 'web', 'A2A-Version': '1.0' }
  const shot = (name: string) =>
    page.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' })
  try {
    const { id } = await post(base + '/registry', {
      cardUrl: new URL('/.well-known/agent-card.json', rpc).href,
      upstream: { mode: 'bearer', token, url: rpc },
    })
    expect(
      (
        await request.patch(base + '/retention', {
          headers,
          data: { retentionSeconds: 6, revision: 0 },
        })
      ).ok(),
    ).toBe(true)
    await page.goto('/workspace')
    await button('调用记录').click()
    const route = base + '/agents/' + id + '/playground'
    const failed = await request.post(route, {
      headers,
      data: {
        jsonrpc: '2.0',
        id: 0,
        method: 'CancelTask',
        params: { id: 'missing-sensitive-task' },
      },
    })
    expect(await failed.json()).toMatchObject({ error: { code: -32001 } })
    const original = '只保存六秒的测试消息'
    const response = await request.post(route, {
      headers,
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'SendMessage',
        params: { message: { messageId: 'echo', role: 'ROLE_USER', parts: [{ text: original }] } },
      },
    })
    expect((await response.json()).result.message.parts[0].text).toBe(original)
    await page.reload()
    await button('调用记录').click()
    await page.locator('tbody tr').first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(original)
    await expect(dialog).toContainText('正文已到期', { timeout: 10000 })
    await expect(dialog).not.toContainText(original)
    await expect(dialog.getByRole('tab', { name: '协议视图' })).toHaveCount(0)
    await shot('expired')
    await page.keyboard.press('Escape')
    await page.locator('tbody').getByText('CancelTask').click()
    await expect(dialog).toContainText('正文已到期')
    await button('回放至结果').click()
    const active = page.locator('article[aria-current=step]')
    await expect(active).toContainText('正文已到期')
    await expect(active).toContainText('异常')
    await expect(page.locator('body')).not.toContainText(
      /missing-sensitive-task|只保存六秒的测试消息/,
    )
    await shot('expired-replay')

    await button('空间设置').click()
    await button('设置留存期限').click()
    await dialog.getByRole('radio', { name: '仅保留元数据' }).check()
    await expect(dialog).toContainText('清除全部已有正文')
    await dialog.getByRole('checkbox').check()
    await shot('retention')
    await button('确认缩短期限').click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('通信正文 · 仅保留元数据')).toBeVisible()
    await button('智能体').click()
    await button('在线体验').click()
    await expect(dialog).toContainText('关闭后无法回看正文和附件')
    const log = dialog.getByRole('log')
    await expect(log).toContainText('正文已到期，无法回看这条消息和附件。')
    await expect(log).not.toContainText('SendMessage')
    await log.getByRole('button', { name: '调用详情' }).click()
    await expect(dialog).toContainText('SendMessage · 正文已到期')
    await button('新对话').click()
    const live = '本次结果仅供实时查看'
    const box = dialog.getByLabel('消息', { exact: true })
    await box.fill(live)
    await box.press('Enter')
    await expect(dialog.getByText(live, { exact: true })).toHaveCount(2)
    await page.keyboard.press('Escape')
    await button('在线体验').click()
    await expect(dialog).not.toContainText(live)
    await expect(dialog.getByTitle('仅保留元数据', { exact: true })).toBeVisible()
    await expect(log).toContainText('仅保留元数据，无法回看这条消息和附件。')
    await expect(log).not.toContainText(/Send(Streaming)?Message/)
    await expect(dialog).not.toContainText(live)
    await shot('history')
    await log.getByRole('button', { name: '调用详情' }).click()
    await expect(log).toContainText(/Send(Streaming)?Message · 仅保留元数据/)
    await expect(dialog).not.toContainText(live)
    await page.keyboard.press('Escape')
    await button('调用拓扑').click()
    await page.getByRole('tab', { name: '通信记录' }).click()
    await expect(
      page.locator('[data-message-key]').filter({ hasText: '仅保留元数据' }).first(),
    ).toBeVisible()
    await expect(page.locator('body')).not.toContainText(live)
    await expect(page.locator('body')).not.toContainText(original)
    expect(received).toHaveLength(2)
  } finally {
    server.close()
    await dispose()
  }
})
