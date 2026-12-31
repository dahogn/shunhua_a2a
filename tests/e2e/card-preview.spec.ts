import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'
import { register } from './signup.js'
import { previewUrl as cardUrl } from './card-source.js'

test('Botpolis 预览、接入与同步只读卡片，拒绝不兼容接口和未经预览的变更', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '测试专用的回环卡片只在 Playwright 本地服务放行')
  const botpolis = JSON.parse(readFileSync('packages/a2a/test/botpolis.json', 'utf8'))
  const original = { ...botpolis, supportedInterfaces: undefined }
  let card = original
  const methods: string[] = []
  const server = createServer((req, res) => {
    methods.push(req.method ?? '')
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(card))
  }).listen(Number(new URL(cardUrl).port), '127.0.0.1')
  await once(server, 'listening')
  const headers = { 'X-Shunhua': 'web' }
  try {
    await page.route('https://botpolis.ai/**', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>',
      }),
    )
    await register(page, {
      name: '卡片测试',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const { id } = await (
      await page.request.post('/api/spaces', { headers, data: { name: '卡片测试空间' } })
    ).json()
    const space = '/api/spaces/' + id
    const registry = space + '/registry'
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await page.setViewportSize({ width: 390, height: 560 })
    await page.goto('/workspace')
    await click('卡片测试空间')
    await click('智能体')
    await click('接入智能体')
    await click('已支持 A2A')
    const layout = () =>
      dialog.evaluate((el) =>
        [el, ...el.querySelectorAll('h2, [role=tab], button[type=submit]')].map((node) =>
          node.getBoundingClientRect().toJSON(),
        ),
      )
    const before = await layout()
    await dialog.getByLabel('同时启用 Client 身份').check()
    await page.getByLabel('Agent Card URL').fill(cardUrl)
    await click('读取卡片')
    await expect(dialog).toContainText('已匹配 A2A 0.3.0 JSON-RPC')
    await expect(dialog).toContainText('不支持任务列表')
    await expect(dialog.getByRole('button', { name: '接入 Server' })).toBeEnabled()
    await expect(dialog).toContainText('技能 (3)')
    const post = (path: string, data?: unknown) => page.request.post(path, { headers, data })
    for (const protocolBinding of ['HTTP+JSON', 'GRPC', 'CUSTOM']) {
      card = {
        ...botpolis,
        url: undefined,
        additionalInterfaces: undefined,
        supportedInterfaces: [{ ...botpolis.supportedInterfaces[0], protocolBinding }],
      }
      await click('重新预览')
      if (protocolBinding !== 'CUSTOM') {
        await expect(dialog).toContainText('已匹配 A2A 1.0 ' + protocolBinding)
        await expect(dialog.getByRole('button', { name: '接入 Server' })).toBeEnabled()
        continue
      }
      await expect(dialog.getByRole('alert')).toContainText(protocolBinding)
      await expect(dialog.getByRole('button', { name: '接入 Server' })).toBeDisabled()
      expect((await post(registry, { cardUrl })).status()).toBe(400)
    }
    expect(await (await page.request.get(registry)).json()).toEqual([])
    card = botpolis
    await click('重新预览')
    await expect(dialog).toContainText('已选中')
    const panel = dialog.getByRole('tabpanel')
    await panel.getByText('技能 (3)').scrollIntoViewIfNeeded()
    expect(await panel.evaluate((el) => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth)).toBe(
      true,
    )
    expect(await layout()).toEqual(before)
    await dialog.getByRole('tab', { name: /Client/ }).click()
    expect(await layout()).toEqual(before)
    await dialog.getByRole('tab', { name: /Server/ }).click()
    await expect(dialog.getByLabel('同时启用 Client 身份')).toBeChecked()
    await expect(dialog.getByLabel('Agent Card URL')).toHaveValue(cardUrl)
    expect(await layout()).toEqual(before)
    await expect(dialog.getByRole('button', { name: '接入 Server' })).toBeInViewport()
    await expect(dialog).toContainText('可选 Bearer')
    await expect(dialog).toContainText('application/json')
    await expect(dialog.getByRole('link', { name: 'Botpolis' })).toHaveAttribute(
      'href',
      botpolis.provider.url,
    )
    await expect(dialog.getByRole('link', { name: '使用文档' })).toHaveAttribute(
      'href',
      botpolis.documentationUrl,
    )
    await expect(dialog.getByRole('img')).toHaveAttribute('src', botpolis.iconUrl)
    for (const skill of botpolis.skills) {
      await expect(dialog).toContainText(skill.name)
      for (const example of skill.examples) await expect(dialog).toContainText(example)
    }
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    // 写入后定时健康检查也只指向本地测试地址。
    const local = {
      ...botpolis,
      supportedInterfaces: [{ ...botpolis.supportedInterfaces[0], url: cardUrl + '/rpc' }],
    }
    card = { ...local, version: '2' }
    await click('接入 Server')
    await expect(dialog.getByRole('alert')).toContainText('重新预览')
    expect(await (await page.request.get(registry)).json()).toEqual([])
    await click('重新预览')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await click('接入 Server')
    await expect(page.locator('article')).toContainText('Botpolis')
    const [managed] = await (await page.request.get(registry)).json()
    expect(managed).toMatchObject({ client: true, keyPrefix: null, cardUrl })
    for (const role of ['Server', 'Client'])
      await expect(page.locator('article').getByText(role, { exact: true })).toBeVisible()
    await click('详情')
    await expect(dialog).toContainText(botpolis.skills[1].examples[0])
    await expect(dialog).not.toContainText('botpolis.ai/a2a')
    await click('关闭')
    const [agent] = await (await page.request.get(space + '/agents')).json()
    const path = registry + '/' + agent.id
    try {
      expect(agent).toMatchObject({
        provider: 'Botpolis',
        iconUrl: botpolis.iconUrl,
        version: '2',
        client: true,
      })
      card = { ...original, protocolVersion: '0.2.0' }
      expect((await post(path + '/sync')).status()).toBe(400)
      expect(
        (await page.request.put(path + '/server', { headers, data: { cardUrl } })).status(),
      ).toBe(400)
      const snapshot = async () =>
        (await (await page.request.get(space + '/agents/' + agent.id)).json()).card
      const retained = await snapshot()
      expect(retained.version).toBe('2')
      expect(JSON.stringify(retained)).not.toMatch(
        /5192|botpolisKey|botpolis\.ai\/a2a|additionalInterfaces/,
      )
      card = { ...local, skills: [{ ...botpolis.skills[0], inputModes: ['application/json'] }] }
      expect((await post(path + '/sync')).ok()).toBe(true)
      expect((await snapshot()).skills).toMatchObject(card.skills)
      expect(await (await page.request.get(space + '/agents?q=play_invite')).json()).toEqual([])
      expect((await (await page.request.get(space + '/invocations')).json()).total).toBe(0)
      expect(new Set(methods)).toEqual(new Set(['GET']))
    } finally {
      await page.request.delete(path, { headers })
    }
  } finally {
    server.close()
  }
})
