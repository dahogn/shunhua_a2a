import { GetTaskRequest, SendMessageRequest, TaskState } from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import type { InvocationDetail, InvocationPage } from '../../packages/contracts/src/index.js'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'

test('桌面目录复用查询，拓扑按帧续读长流并完整回放', async ({ page, baseURL }) => {
  test.skip(!!process.env.WEB_URL, '需要放行本地 SDK 服务')
  test.setTimeout(60000)
  const { base, space, post, issue, dispose } = await gatewaySpace(page.request, '增量观测')
  const gate = Promise.withResolvers<void>()
  const streamChunks = Array.from({ length: 102 }, (_, i) => '片' + i + '/')
  const { rpc, token, server } = await protocolAgent(5242, () => gate.promise, { streamChunks })
  try {
    const { id } = await post(base + '/registry', {
      cardUrl: new URL('/.well-known/agent-card.json', rpc).href,
      upstream: { mode: 'bearer', token, url: rpc },
    })
    const client = await sdkClient(
      baseURL + '/spaces/' + space + '/agents/' + id + '/',
      await issue(),
    )
    let catalogs = 0
    const cursors: (string | null)[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname === base + '/agents') catalogs++
      if (url.pathname.startsWith(base + '/invocations/'))
        cursors.push(url.searchParams.get('after'))
    })
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.goto('/workspace')
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await click('智能体')
    await expect(page.getByRole('article')).toContainText('协议对照')
    expect(catalogs).toBe(0)
    const catalog = page.waitForResponse((r) => new URL(r.url()).pathname === base + '/agents')
    await click('调用拓扑')
    await (await catalog).finished()
    for (let i = 0; i < 2; i++) {
      await click('选择智能体')
      await expect(page.getByRole('option', { name: /协议对照/ })).toBeVisible()
      await page.keyboard.press('Escape')
    }
    expect(catalogs).toBe(1)
    await page.getByRole('tab', { name: '通信记录' }).click()
    const input = SendMessageRequest.fromJSON({
      message: { messageId: 'stream', role: 'ROLE_USER', parts: [{ text: '长流请求' }] },
    })
    const stream = client.sendMessageStream(input)
    const first = await stream.next()
    expect(first.value?.payload?.$case).toBe('task')
    const panel = page.getByRole('complementary', { name: '通信记录' })
    await expect(panel).toContainText('长流请求')
    await expect(panel.locator('article')).toHaveCount(2)
    await expect(panel.locator('[aria-busy=true]')).toHaveCount(0)
    gate.resolve()
    for await (const event of stream) expect(event.payload).toBeTruthy()
    await expect(panel).toContainText(streamChunks.join(''), { timeout: 10000 })
    expect(cursors.filter((after) => after === null)).toHaveLength(1)
    expect(cursors).toContain('2')
    await panel.getByRole('button', { name: '详情', exact: true }).last().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('tab', { name: '协议视图' }).click()
    await expect(dialog.getByRole('button', { name: /回放至第/ })).toHaveCount(105)
    await click('回放至第 105 帧')
    await expect(page.getByRole('group', { name: '历史回放' })).toContainText('105 / 105')
    const active = panel.locator('article[aria-current=step]')
    await expect(active).toContainText(streamChunks.join(''))
    await active.getByRole('button', { name: '展开全文' }).click()
    await expect(active.getByRole('button', { name: '收起正文' })).toBeVisible()
    await expect(active).toBeInViewport()
    await page.screenshot({
      path: test.info().outputPath('incremental.png'),
      animations: 'disabled',
    })
    // 从记录重新打开已结束的长流，验证冷读也会自动翻页。
    cursors.length = 0
    await click('调用记录')
    await page.locator('tbody').getByText('SendStreamingMessage', { exact: true }).click()
    await expect(dialog.getByRole('button', { name: /回放至第/ })).toHaveCount(105)
    expect(cursors).toEqual([null, '100'])
  } finally {
    gate.resolve()
    server.close()
    server.closeAllConnections()
    await dispose()
  }
})

test('从协议帧回放流式产物，返回实时后按相同时间范围逐条核对调用', async ({ page, baseURL }) => {
  test.skip(!!process.env.WEB_URL, '需要放行本地 SDK 服务')
  test.setTimeout(60000)
  const { request } = page
  const { base, space, post, issue, dispose } = await gatewaySpace(request, '协作观测')
  const { rpc, token, server, received } = await protocolAgent(5242)
  try {
    const { id } = await post(base + '/registry', {
      cardUrl: new URL('/.well-known/agent-card.json', rpc).href,
      upstream: { mode: 'bearer', token, url: rpc },
    })
    const client = await sdkClient(
      baseURL + '/spaces/' + space + '/agents/' + id + '/',
      await issue(),
    )
    const input = (messageId: string, text: string) =>
      SendMessageRequest.fromJSON({
        message: { messageId, role: 'ROLE_USER', parts: [{ text }] },
      })
    let taskId = ''
    for await (const { payload } of client.sendMessageStream(input('stream', '生成分片产物'))) {
      if (payload?.$case === 'task') taskId = payload.value.id
    }
    expect(taskId).toBeTruthy()
    await expect(client.getTask(GetTaskRequest.fromJSON({ id: taskId }))).resolves.toMatchObject({
      status: { state: TaskState.TASK_STATE_COMPLETED },
    })
    const records = async (suffix = ''): Promise<InvocationPage> =>
      (await request.get(base + '/invocations' + suffix)).json()
    const { items } = await records('?order=asc')
    expect(items.map((r) => r.method)).toEqual(['SendStreamingMessage', 'GetTask'])
    const stream: InvocationDetail = await (
      await request.get(base + '/invocations/' + items[0].id)
    ).json()
    expect(stream.events).toHaveLength(5)
    const detail = base + '/invocations/' + stream.id
    expect(await (await request.get(detail + '?limit=1')).json()).toMatchObject({
      moreEvents: true,
      events: stream.events.slice(0, 1),
    })
    expect(await (await request.get(detail + '?after=2&limit=3')).json()).toMatchObject({
      moreEvents: false,
      events: stream.events.slice(2),
    })
    expect((await request.get(detail + '?after=-1')).status()).toBe(400)
    expect((await request.get(detail + '?limit=101')).status()).toBe(400)
    await page.setViewportSize({ width: 1600, height: 1280 })
    await page.goto('/workspace')
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    const shot = (name: string) =>
      page.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' })
    await click('调用记录')
    await page.locator('tbody').getByText('SendStreamingMessage', { exact: true }).click()
    await page.getByRole('dialog').getByRole('tab', { name: '协议视图' }).click()
    const subscription = page.waitForRequest((r) => new URL(r.url()).pathname === base + '/canvas')
    await click('回放至第 3 帧')
    const range = new URL((await subscription).url()).search
    await expect(page.getByRole('combobox', { name: '拓扑视图' })).toHaveText('协议视图')
    const panel = page.getByRole('complementary', { name: '通信记录' })
    const active = panel.locator('article[aria-current=step]')
    const preview = active.locator('span[aria-busy]')
    const player = page.getByRole('group', { name: '历史回放' })
    await expect(active).toHaveAttribute('data-message-key', stream.id + '/2')
    await expect(preview).toBeVisible()
    await expect(preview).toBeInViewport()
    await expect(preview).toContainText('舜')
    await expect(preview).not.toContainText('华')
    await expect(active).toContainText('第 3 帧')
    await expect(active).not.toContainText(/\d+ ms/)
    await expect(player).toContainText('3 / 7')
    await expect(player.locator('time')).toHaveAttribute('datetime', stream.events[2].occurredAt)
    const view = () => page.locator('.react-flow__viewport').evaluate((el) => el.style.transform)
    const initial = await view()
    await shot('frame')
    const incoming = '回放期间收到的消息'
    await client.sendMessage(input('live', incoming))
    await click('下一事件')
    await expect(preview).toContainText('舜华')
    await expect(player).toContainText('4 / 7')
    await expect(panel).not.toContainText(incoming)
    await click('下一事件')
    await expect(active).toContainText(stream.durationMs + ' ms')
    await expect(player).toContainText('5 / 7')
    expect(await view()).toBe(initial)
    await click('回到实时')
    await expect(panel).toContainText(incoming)
    const current = await records(range)
    expect(current.total).toBe(3)
    expect(received.map((r) => r.method)).toEqual([
      'SendStreamingMessage',
      'GetTask',
      'SendMessage',
    ])
    const rows = panel.locator('article[data-message-key]')
    await expect(rows).toHaveCount(6)
    const keys = await rows.evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-message-key')),
    )
    expect(keys.sort()).toEqual(current.items.flatMap((r) => [r.id + '/1', r.id + '/2']).sort())
    await expect(panel.locator('[aria-busy=true]')).toHaveCount(0)
    expect(await view()).toBe(initial)
    await shot('live')
  } finally {
    server.close()
    server.closeAllConnections()
    await dispose()
  }
})
