import { randomUUID } from 'node:crypto'
import { SendMessageRequest } from '@a2a-js/sdk'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'

test.use({ viewport: { width: 1440, height: 900 } })

test('同址变更按首次检测记录，调用保留当时的卡片，时间轴和详情遵守观测权限', async ({
  page,
  request,
  baseURL,
}) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(90000)
  const { space, base, post, issue, dispose } = await gatewaySpace(page.request, '仓储协作')
  const peer = await gatewaySpace(request, '运营复核')
  const { card, rpc, server, token, received } = await protocolAgent(5263, undefined, {
    name: '订单核对助手',
  })
  const headers = { 'X-Shunhua': 'web' }
  const get = async (path: string, actor: APIRequestContext = page.request) => {
    const response = await actor.get(path)
    expect(response.ok(), path).toBe(true)
    const text = await response.text()
    expect(text.includes(token) || text.includes('127.0.0.1:5263')).toBe(false)
    return JSON.parse(text)
  }
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const capture = (name: string) =>
    page.screenshot({ path: 'output/agent-changes/' + name + '.png', animations: 'disabled' })
  try {
    Object.assign(card.skills[0], { name: '单笔核对', description: '按订单号核对出库结果' })
    card.description = '核对订单和仓库出库记录'
    const from = new Date(Date.now() - 60000).toISOString()
    const { id } = await post(base + '/registry', {
      cardUrl: new URL('/.well-known/agent-card.json', rpc).href,
      upstream: { mode: 'bearer', token, url: rpc },
    })
    const service = base + '/agents/' + id
    const registry = base + '/registry/' + id
    const history = service + '/changes'
    const initial = await get(history)
    expect(initial).toMatchObject({ total: 1, items: [{ kind: 'initial', version: '1.0.0' }] })
    const client = await sdkClient(
      baseURL + '/spaces/' + space + '/agents/' + id + '/',
      await issue(),
    )
    const call = () =>
      client.sendMessage(
        SendMessageRequest.fromJSON({
          message: {
            messageId: randomUUID(),
            role: 'ROLE_USER',
            parts: [{ text: '核对订单 A-102' }],
          },
        }),
      )
    await call()
    // 同一地址、相同声明版本，收窄输出格式并增加一项技能。
    card.defaultOutputModes = ['text/plain']
    card.skills.push({
      ...card.skills[0],
      id: 'batch',
      name: '批量核对',
      description: '核对出库清单',
    })
    await post(service + '/check')
    const pending = (await get(history)).items[0]
    expect(pending).toMatchObject({
      kind: 'changed',
      version: '1.0.0',
      previousVersion: '1.0.0',
      syncedAt: null,
      risky: true,
      differences: expect.arrayContaining([
        expect.objectContaining({ field: 'output' }),
        expect.objectContaining({ field: 'skillAdded', skill: '批量核对' }),
      ]),
    })
    await post(service + '/check')
    expect(await get(history)).toMatchObject({ total: 2, items: [pending, initial.items[0]] })
    expect((await get(service)).card.skills).toHaveLength(1)
    expect(received).toHaveLength(1)
    await call()

    await page.goto('/workspace')
    await click('智能体')
    await click('管理')
    await click('同步')
    const preview = page.getByRole('dialog', { name: '同步 Agent Card' })
    await expect(preview).toContainText('与已同步卡片对比')
    await expect(preview).toContainText('可能影响现有调用')
    await capture('preview')
    await click('确认同步')
    await expect(preview).toBeHidden()
    await page.keyboard.press('Escape')
    expect((await get(service)).card.skills).toHaveLength(2)
    const published = (await get(history)).items[0]
    expect(published).toMatchObject({ ...pending, syncedAt: expect.any(String) })
    await call()
    card.version = '2.0.0'
    card.skills.shift()
    await post(registry + '/sync')
    await call()
    const updated = await get(history)
    expect(updated.total).toBe(3)
    const latest = updated.items[0]
    expect(latest).toMatchObject({ version: '2.0.0', previousVersion: '1.0.0' })
    const original = { agentVersion: '1.0.0', snapshotId: initial.items[0].id }
    const records = await get(base + '/invocations?order=asc')
    expect(records.items).toMatchObject([
      original,
      { ...original, change: { id: pending.id } },
      { agentVersion: '1.0.0', snapshotId: published.id },
      { agentVersion: '2.0.0', snapshotId: latest.id },
    ])
    const during = await get(base + '/invocations/' + records.items[1].id)
    expect(during.snapshot).toMatchObject({
      skills: ['单笔核对'],
      output: ['text/plain', 'application/json'],
      streaming: true,
    })
    expect((await get(base + '/invocations/' + records.items[2].id)).snapshot).toMatchObject({
      skills: ['单笔核对', '批量核对'],
      output: ['text/plain'],
    })
    await click('详情')
    await page.getByRole('tab', { name: '变更历史' }).click()
    const changes = page.getByRole('tabpanel', { name: '变更历史' })
    await expect(changes).toContainText('单笔核对')
    await expect(changes).toContainText('2.0.0')
    await expect(page.getByRole('dialog').getByText(/负责人.*2\.0\.0/)).toBeVisible()
    await changes.getByText(/版本号未变化/).click()
    await expect(changes.getByText('批量核对')).toBeVisible()
    await capture('history')
    await page.keyboard.press('Escape')
    await click('调用记录')
    const row = page.locator('tbody tr').filter({ hasText: 'SendMessage' }).first()
    await expect(row).toContainText('2.0.0')
    await capture('records')
    await row.click()
    await click('查看变更')
    await expect(page.getByRole('dialog').last()).toContainText('单笔核对')
    await capture('call')
    await page.keyboard.press('Escape')
    await page.getByRole('tab', { name: '调用信息' }).click()
    const info = page.getByRole('tabpanel', { name: '调用信息' })
    await info.locator('summary').filter({ hasText: '调用时的服务能力' }).click()
    await expect(info).toContainText('批量核对')
    await expect(info).not.toContainText('单笔核对')
    await capture('snapshot')
    await page.keyboard.press('Escape')
    await click('调用拓扑')
    await expect(page.getByText('4 次调用', { exact: true })).toBeVisible()
    await page
      .getByRole('button', { name: /次智能体变更/ })
      .first()
      .click()
    await expect(page.getByRole('dialog', { name: '智能体变更' })).toContainText(card.name)
    await capture('timeline')

    const markers = base + '/canvas/changes?from=' + from + '&to=' + new Date().toISOString()
    expect((await request.get(history)).status()).toBe(403)
    const invite = await post(base + '/invitations', { email: peer.login.email })
    const join = await request.post(base + '/invitations/' + invite.id + '/accept', { headers })
    expect(join.ok()).toBe(true)
    expect((await get(history, request)).total).toBe(3)
    expect(await get(markers, request)).toContainEqual(expect.objectContaining({ id: latest.id }))
    // 尚未发布的名称与声明只供负责人核对；恢复时关闭待确认项，保持原快照。
    card.version = 'draft-version'
    card.skills[0].name = '待发布技能'
    await post(service + '/check')
    const unpublished = (await get(history)).items[0]
    expect(unpublished.version).toBe('draft-version')
    expect(JSON.stringify(await get(history, request))).not.toMatch(/待发布技能|draft-version/)
    card.version = '2.0.0'
    card.skills[0].name = '批量核对'
    await post(service + '/check')
    await post(service + '/check')
    const restored = await get(history)
    expect(restored.total).toBe(5)
    expect(restored.items[0]).toMatchObject({ kind: 'restored' })
    expect(restored.items[1]).toMatchObject({
      id: unpublished.id,
      supersededAt: expect.any(String),
    })
    await call()
    expect((await get(base + '/invocations')).items[0]).toMatchObject({
      snapshotId: latest.id,
      change: { id: restored.items[0].id },
    })
    const access = registry + '/access'
    const { revision } = await get(access)
    const rules = [{ caller: '*', discover: true, invoke: false, observe: false, readBody: false }]
    const saved = await page.request.put(access, { headers, data: { revision, rules } })
    expect(saved.ok()).toBe(true)
    expect((await request.get(service)).ok()).toBe(true)
    expect([403, 404]).toContain((await request.get(history)).status())
    expect(await get(markers, request)).toEqual([])
    expect((await get(base + '/invocations', request)).total).toBe(0)
  } finally {
    server.close()
    await dispose()
    await peer.dispose()
  }
})
