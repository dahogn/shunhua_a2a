import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { gatewaySpace } from '../e2e/gateway-fixture.js'
import { protocolAgent } from '../e2e/protocol-agent.js'
import { signupWithRetry } from '../e2e/signup.js'
import { terminal } from './process.js'

test('受保护的本机服务由 Connector 添加独立凭证，空间用户通过浏览器完成流式试用', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120000)
  const owner = await gatewaySpace(page.request, '本机服务认证')
  const { email, password } = owner.login
  const { server, token, rpc, received } = await protocolAgent(5237, undefined, {
    name: '本机凭证校验',
    streamText: '生成样例产物',
  })
  const { cli, connect } = terminal(randomUUID(), password, undefined, 'zh-CN', token)
  const origin = new URL(rpc).origin
  let link: ReturnType<typeof connect> | undefined
  let loggedIn = false
  try {
    const config = test.info().outputPath('local.json')
    await writeFile(config, JSON.stringify({ rpcUrl: rpc, bearerEnv: 'LOCAL_AGENT_TOKEN' }), 'utf8')
    await cli(
      ['login', '--server', baseURL!, '--space', owner.space, '--email', email, '--password-stdin'],
      password + '\n',
    )
    loggedIn = true
    expect(await cli(['connect', origin], 'y\n', false)).toContain('--auth')
    link = connect(origin, '--auth', config)
    const id = await link.online()
    await page.goto('/workspace')
    await page.getByRole('button', { name: '智能体', exact: true }).click()
    const tile = page.getByRole('article').filter({ hasText: '本机凭证校验' })
    await tile.getByRole('button', { name: '在线体验' }).click()
    const chat = page.getByRole('dialog')
    const box = chat.getByLabel('消息', { exact: true })
    await box.fill('生成样例产物')
    await box.press('Enter')
    await expect(chat.getByRole('log').locator('section')).toContainText('舜华', { timeout: 15000 })
    await page.screenshot({ path: test.info().outputPath('protected.png'), animations: 'disabled' })
    expect(received.map((r) => r.method)).toEqual(['SendStreamingMessage'])
    const registry = await (await page.request.get(owner.base + '/registry')).json()
    const records = await (await page.request.get(owner.base + '/invocations')).json()
    expect(JSON.stringify([registry, records]).includes(token)).toBe(false)
    expect(records.items).toMatchObject([{ targetId: id, status: 'OK' }])
  } finally {
    await link?.stop()
    server.close()
    server.closeAllConnections()
    try {
      if (loggedIn) await cli(['logout', '--forget-device'])
    } finally {
      await owner.dispose()
    }
  }
})

test('本机服务通过部署入口上线，同事从目录试用，负责人核对心跳和离线', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(155000)
  const owner = await gatewaySpace(page.request, '协作研究组')
  const { email, password } = owner.login
  const { cli, connect } = terminal(randomUUID(), password)
  const { server, received } = await protocolAgent(5237, undefined, {
    anonymous: true,
    streamText: '生成样例产物',
  })
  const peer = await browser.newPage({ baseURL })
  const headers = { 'X-Shunhua': 'web' }
  let link: ReturnType<typeof connect> | undefined
  try {
    const colleague = randomUUID() + '@example.test'
    const signup = await signupWithRetry(() =>
      peer.request.post('/api/auth/sign-up/email', {
        headers,
        data: { name: '数据工程师', email: colleague, password: randomUUID() },
      }),
    )
    expect(signup.ok()).toBe(true)
    const invite = await owner.post(owner.base + '/invitations', { email: colleague })
    expect(
      (
        await peer.request.post(owner.base + '/invitations/' + invite.id + '/accept', { headers })
      ).ok(),
    ).toBe(true)
    await cli(
      ['login', '--server', baseURL!, '--space', owner.space, '--email', email, '--password-stdin'],
      password + '\n',
    )
    link = connect('http://localhost:5237')
    const id = await link.online()
    await peer.goto('/workspace')
    await peer.getByRole('button', { name: '智能体', exact: true }).click()
    const tile = peer.getByRole('article').filter({ hasText: '协议对照' })
    await expect(tile.getByRole('button', { name: '管理' })).toHaveCount(0)
    await tile.getByRole('button', { name: '在线体验' }).click()
    const chat = peer.getByRole('dialog')
    const message = '请核对设备清单'
    const box = chat.getByLabel('消息', { exact: true })
    await box.fill(message)
    await box.press('Enter')
    const reply = chat.locator('article .is-assistant').getByText(message, { exact: true })
    const alert = chat.getByRole('alert')
    await expect(reply.or(alert).first()).toBeVisible({ timeout: 10000 })
    if (await alert.count()) {
      const [call] = (await (await page.request.get(owner.base + '/invocations')).json()).items
      throw new Error(
        JSON.stringify({
          failure: call?.failure,
          received: received.length,
          forwarded: !!call?.forwardedAt,
          first: !!call?.firstResponseAt,
          connections: link.read().match(/服务已上线/g)?.length,
        }),
      )
    }
    await expect(reply).toBeVisible()
    await peer.screenshot({ path: test.info().outputPath('shared.png'), animations: 'disabled' })
    await chat.getByRole('button', { name: '新对话', exact: true }).click()
    await box.fill('生成样例产物')
    await box.press('Enter')
    await expect(chat.getByRole('log').locator('section')).toContainText('舜华')
    await peer.screenshot({ path: test.info().outputPath('artifact.png'), animations: 'disabled' })
    await page.bringToFront()
    await page.goto('/workspace')
    await page.getByRole('button', { name: '智能体', exact: true }).click()
    await page.getByRole('button', { name: '管理', exact: true }).click()
    const dialog = page.getByRole('dialog')
    const info = dialog.getByRole('status').filter({ hasText: 'Connector' })
    await expect(info).toHaveText('Connector · 已连接')
    await expect(dialog.getByLabel('本机卡片地址', { exact: true })).toHaveValue(
      'http://localhost:5237/.well-known/agent-card.json',
    )
    await page.screenshot({ path: test.info().outputPath('online.png'), animations: 'disabled' })
    const records = (await (await page.request.get(owner.base + '/invocations')).json()).items
    expect(records).toMatchObject([
      { targetId: id, callerName: '数据工程师', status: 'OK', taskState: 'TASK_STATE_COMPLETED' },
      { id: expect.any(String), targetId: id, callerName: '数据工程师', status: 'OK' },
    ])
    await link.stop()
    await expect(info).toHaveText('Connector · 离线', { timeout: 24000 })
    await page.screenshot({ path: test.info().outputPath('offline.png'), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '管理', exact: true })).toBeFocused()
    expect(received).toHaveLength(2)
  } finally {
    await link?.stop()
    server.close()
    server.closeAllConnections()
    await peer.close()
    try {
      await cli(['logout', '--forget-device'])
    } finally {
      await owner.dispose()
    }
  }
})
