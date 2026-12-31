import { test, expect } from '@playwright/test'
import { gatewaySpace } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'

test('同一管理面板内首次添加凭证后，再次编辑和同步都保留新凭证', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  const { base, post, dispose } = await gatewaySpace(page.request, '凭证管理')
  const { rpc, token, server } = await protocolAgent(5218, undefined, { anonymous: true })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const auth = page.getByRole('combobox', { name: '服务端认证' })
  try {
    await post(base + '/registry', { cardUrl: new URL('/.well-known/agent-card.json', rpc).href })
    await page.goto('/workspace')
    await click('智能体')
    await click('管理')
    await click('编辑 Server')
    await expect(auth).toHaveText('匿名访问')
    await click('读取卡片')
    await expect(page.getByRole('button', { name: '重新预览' })).toBeVisible()
    await auth.click()
    await page.getByRole('option', { name: 'Bearer Token' }).click()
    await page.getByLabel('上游 Bearer 令牌').fill(token)
    await click('保存并同步')
    await expect(page.getByText(/已配置 Bearer 令牌/)).toBeVisible()
    for (const action of ['编辑 Server', '同步']) {
      await click(action)
      await expect(auth).toContainText('保留现有凭证')
      await click('取消')
    }
  } finally {
    server.close()
    await dispose()
  }
})

test('在服务管理中限制个人权限后，所有者可以查看关系，不能回读个人正文或继续调用', async ({
  page,
}) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(60000)
  const { request } = page
  const { base, post, dispose } = await gatewaySpace(request, '项目负责人')
  const { rpc, token, server, received } = await protocolAgent(5218)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  try {
    const owner = (await (await request.get('/api/me')).json()).user
    const { id } = await post(base + '/registry', {
      cardUrl: new URL('/.well-known/agent-card.json', rpc).href,
      upstream: { mode: 'bearer', token, url: rpc },
    })
    const route = base + '/agents/' + id + '/playground'
    const text = '观察员看不到的原文'
    const send = () =>
      request.post(route, {
        headers: { 'X-Shunhua': 'web', 'A2A-Version': '1.0' },
        data: {
          jsonrpc: '2.0',
          id: 1,
          method: 'SendMessage',
          params: { message: { messageId: 'echo', role: 'ROLE_USER', parts: [{ text }] } },
        },
      })
    const first = await send()
    expect((await first.json()).result.message.parts[0].text).toBe(text)
    const history = route + '/conversations/' + first.headers()['x-shunhua-conversation-id']
    expect(await (await request.get(history)).text()).toContain(text)
    await page.goto('/workspace')
    await button('智能体').click()
    await button('管理').click()
    await button('访问权限').click()
    const dialog = page.getByRole('dialog', { name: '访问权限' })
    await dialog.getByRole('combobox', { name: '添加单独规则' }).click()
    await page
      .getByRole('option', { name: '成员 · 项目负责人 · ' + owner.id.slice(-8), exact: true })
      .click()
    const rule = dialog.getByRole('group', { name: /成员.*项目负责人/ })
    await rule.getByLabel('阅读正文').uncheck()
    await rule.getByLabel('发起调用').uncheck()
    await page.screenshot({ path: test.info().outputPath('access.png'), animations: 'disabled' })
    await button('保存权限').click()
    await expect(dialog).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(button('仅可发现')).toBeDisabled()
    expect((await send()).status()).toBe(403)
    expect((await request.get(history)).status()).toBe(403)
    const personal = base + '/conversations/' + first.headers()['x-shunhua-conversation-id']
    const headers = { 'X-Shunhua': 'web' }
    expect((await request.patch(personal, { headers, data: { archived: true } })).status()).toBe(
      404,
    )
    expect((await request.delete(personal, { headers })).status()).toBe(404)
    for (const path of [base, route]) {
      expect(
        (await (await request.get(path + '/conversations?q=' + encodeURIComponent(text))).json())
          .items,
      ).toEqual([])
    }
    expect(received).toHaveLength(1)
    await button('调用记录').click()
    await page.locator('tbody tr').first().click()
    await expect(page.getByRole('dialog')).toContainText('无权阅读')
    await expect(page.getByRole('dialog')).not.toContainText(text)
    await page.screenshot({
      path: test.info().outputPath('restricted.png'),
      animations: 'disabled',
    })

    await button('回放至结果').click()
    const active = page.locator('article[aria-current=step]')
    await expect(active).toContainText('正文受限')
    await expect(active).toContainText('未获授权')
    await expect(active).toContainText(/\d+ ms/)
    await expect(page.locator('body')).not.toContainText(text)
    await page.screenshot({
      path: test.info().outputPath('restricted-replay.png'),
      animations: 'disabled',
    })

    // 单独放开调用，确认当前响应可用，历史正文和会话标题仍受限。
    const access = base + '/registry/' + id + '/access'
    const { revision, rules } = await (await request.get(access)).json()
    rules[1].invoke = true
    expect(
      (
        await request.put(access, {
          headers: { 'X-Shunhua': 'web' },
          data: { revision, rules },
        })
      ).ok(),
    ).toBe(true)
    const live = await send()
    expect((await live.json()).result.message.parts[0].text).toBe(text)
    expect((await request.get(history)).status()).toBe(403)
    expect((await (await request.get(base + '/conversations')).json()).items).toEqual([])
    await page.reload()
    await button('智能体').click()
    await button('在线体验').click()
    await expect(page.getByRole('dialog')).toContainText('无权回看正文')
    await expect(page.getByRole('dialog')).not.toContainText(text)
    expect(received).toHaveLength(2)
  } finally {
    server.close()
    await dispose()
  }
})
