import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, test, type Page } from '@playwright/test'
import { SendMessageRequest, Message } from '@a2a-js/sdk'
import {
  ClientFactory,
  DefaultAgentCardResolver,
  JsonRpcTransportFactory,
} from '@a2a-js/sdk/client'
import { legacyCard as cardUrl, legacyRpc as url } from './card-source.js'
import { startLegacyAgent } from './legacy-agent.js'
import { register } from './signup.js'

const headers = { 'X-Shunhua': 'web' }
async function setup(page: Page) {
  await register(page, {
    name: '协议验收',
    email: randomUUID() + '@example.test',
    password: randomUUID(),
  })
  const post = async (path: string, data?: object) => {
    const response = await page.request.post(path, { headers, data })
    if (!response.ok())
      throw new Error(path + ' ' + response.status() + ' ' + (await response.json()).message)
    return response.json().catch(() => null)
  }
  const { id } = await post('/api/spaces', { name: '协议验收空间' })
  const root = '/api/spaces/' + id
  return { post, root, registry: root + '/registry' }
}

// 仅显式验收时匿名查询公开结果。只在本地卡片中筛选接口，业务直连原地址。
test('Botpolis 公开卡片及其 0.3 接口', async ({ page }) => {
  test.skip(!!process.env.WEB_URL || process.env.BOTPOLIS_LIVE !== '1')
  test.setTimeout(60000)
  const live = 'https://botpolis.ai/.well-known/agent-card.json'
  const card = await (await fetch(live, { redirect: 'error' })).json()
  expect(card.url).toBe('https://botpolis.ai/a2a')
  expect(card.protocolVersion).toBe('0.3.0')
  const { post, registry, root } = await setup(page)
  const server = createServer((req, res) => {
    if (req.method !== 'GET') return res.writeHead(405).end()
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ...card, supportedInterfaces: undefined }))
  }).listen(Number(new URL(cardUrl).port), '127.0.0.1')
  await once(server, 'listening')
  try {
    for (const source of [cardUrl, live]) {
      const preview = await post(registry + '/preview', { cardUrl: source })
      const selected = preview.interfaces[preview.selectedIndex]
      expect(selected.url).toBe(card.url)
      expect(selected.protocolVersion).toBe(source === live ? '1.0' : '0.3.0')
      const { id } = await post(registry, { cardUrl: source, revision: preview.revision })
      try {
        const endpoint = root + '/agents/' + id + '/playground'
        if (source === live) {
          await page.goto('/workspace')
          const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
          await click('协议验收空间')
          await click('智能体')
          await click('在线体验')
          const dialog = page.getByRole('dialog')
          const log = dialog.getByRole('log')
          await dialog
            .getByLabel('消息', { exact: true })
            .fill('Which MCP server should my agent use to read Google Sheets?')
          const received = page.waitForResponse(
            (r) => r.url().endsWith(endpoint) && r.request().method() === 'POST',
          )
          await click('发送')
          const reply = await (await received).json()
          const text = reply.result.message.parts[0].text
          expect(text.length).toBeGreaterThan(0)
          await expect(log).toContainText(text.slice(0, 24))
          await click('关闭')
          await click('在线体验')
          await expect(log).toContainText(text.slice(0, 24))
          const history = endpoint + '/conversations'
          const { items } = await (await page.request.get(history)).json()
          const saved = await (await page.request.get(history + '/' + items[0].id)).json()
          expect(saved.invocations[0].events[1].payload).toEqual(reply)
          console.log('Botpolis', selected.protocolVersion, '关闭后完整回放', text.length, '字符')
          continue
        }
        const reply = await page.request.post(endpoint, {
          headers: { ...headers, 'A2A-Version': '1.0' },
          data: {
            jsonrpc: '2.0',
            id: 'lookup',
            method: 'SendMessage',
            params: {
              message: {
                role: 'ROLE_USER',
                messageId: randomUUID(),
                parts: [{ text: 'best MCP server for Postgres' }],
              },
            },
          },
        })
        const data = await reply.json()
        expect(data.error).toBeUndefined()
        expect(data.id).toBe('lookup')
        const result = data.result
        const contents =
          result.message?.parts ??
          result.task?.artifacts?.flatMap((a: { parts: unknown[] }) => a.parts)
        expect(contents?.some((p: { text?: string }) => p.text?.length)).toBe(true)
        console.log(
          'Botpolis',
          selected.protocolVersion,
          result.task?.status.state ?? 'message',
          contents.length,
          contents[0].text?.slice(0, 100),
        )
      } finally {
        await page.request.delete(registry + '/' + id, { headers })
      }
    }
  } finally {
    server.close()
  }
})

test('官方 0.3 智能体经 1.0 网关调用、续答、恢复订阅和取消', async ({ page, baseURL }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(60000)
  const { post, root, registry } = await setup(page)
  const { server, token, calls } = await startLegacyAgent()
  let path = ''
  try {
    const upstream = { mode: 'bearer', token, url, extendedUrl: url }
    const preview = await post(registry + '/preview', { cardUrl, upstream })
    expect(preview.extended).toBe(true)
    expect(preview.card.description).toBe('已授权的字数助手')
    const { id } = await post(registry, {
      cardUrl,
      upstream,
      revision: preview.revision,
      client: true,
    })
    path = registry + '/' + id
    const target = root + '/agents/' + id
    const { card } = await (await page.request.get(target)).json()
    expect(card.supportedInterfaces).toEqual([
      {
        protocolBinding: 'JSONRPC',
        protocolVersion: '1.0',
        url: expect.stringContaining('/agents/' + id),
      },
      expect.objectContaining({ protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }),
      expect.objectContaining({ protocolBinding: 'GRPC', protocolVersion: '1.0' }),
    ])
    const rpc = card.supportedInterfaces[0].url
    await post(root + '/me/key')
    const { key } = await post(root + '/me/key/reveal')
    const fetchImpl: typeof fetch = async (input, init) => {
      const dest = new URL(input instanceof Request ? input.url : input)
      if (dest.origin !== baseURL) throw new Error('网关地址不匹配')
      const h = new Headers(init?.headers)
      h.set('Authorization', 'Bearer ' + key)
      return fetch(dest, { ...init, headers: h, redirect: 'error' })
    }
    const client = await new ClientFactory({
      cardResolver: new DefaultAgentCardResolver({ fetchImpl }),
      transports: [new JsonRpcTransportFactory({ fetchImpl })],
    }).createFromUrl(rpc)
    const parts = [
      { text: '中文' },
      { data: { number: 5 } },
      { raw: 'YWJj', filename: 'a.txt', mediaType: 'text/plain' },
    ]
    const result = await client.sendMessage(
      SendMessageRequest.fromJSON({
        message: { role: 'ROLE_USER', messageId: randomUUID(), parts },
        configuration: { returnImmediately: false },
      }),
    )
    if (!('messageId' in result)) throw new Error('期待消息')
    expect(Message.toJSON(result)).toMatchObject({
      role: 'ROLE_AGENT',
      parts: [{ text: '字符数 2' }, ...parts.slice(1)],
    })
    expect(calls).toEqual([
      'agent/getAuthenticatedExtendedCard',
      'agent/getAuthenticatedExtendedCard',
      'message/send',
    ])
    const unsupported = await page.request.post(rpc, {
      headers: { Authorization: 'Bearer ' + key, 'A2A-Version': '1.0' },
      data: { jsonrpc: '2.0', method: 'ListTasks', id: 'no-list' },
    })
    expect(await unsupported.json()).toMatchObject({ id: 'no-list', error: { code: -32004 } })
    expect(calls).toHaveLength(3)
    await page.goto('/workspace')
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await click('协议验收空间')
    await click('智能体')
    await click('详情')
    await page.getByRole('tab', { name: '接入信息' }).click()
    await expect(page.getByRole('dialog')).toContainText('GetTask')
    await expect(page.getByRole('dialog')).not.toContainText('ListTasks')
    await click('关闭')
    await click('在线体验')
    const dialog = page.getByRole('dialog')
    const log = dialog.getByRole('log')
    const send = async (text: string, action = '发送') => {
      await dialog.getByLabel('消息', { exact: true }).fill(text)
      await click(action)
    }
    await send('等待输入')
    await expect(log).toContainText('等待补充输入')
    const history = await (await page.request.get(target + '/playground/conversations')).json()
    const saved = await (
      await page.request.get(target + '/playground/conversations/' + history.items[0].id)
    ).json()
    expect(saved.activeTaskId).toBeTruthy()
    await post(path + '/key')
    const other = await post(path + '/key/reveal')
    const before = calls.length
    const forbidden = await page.request.post(rpc, {
      headers: { Authorization: 'Bearer ' + other.key, 'A2A-Version': '1.0' },
      data: { jsonrpc: '2.0', id: 'other', method: 'GetTask', params: { id: saved.activeTaskId } },
    })
    expect(await forbidden.json()).toMatchObject({ id: 'other', error: { code: -32001 } })
    expect(calls).toHaveLength(before)
    await click('关闭')
    await click('在线体验')
    await send('协议转换', '继续任务')
    await expect(log).toContainText('任务 · 已完成')
    await expect(log).toContainText('字符数 4')
    await click('新对话')
    await send('持续统计')
    await expect(log).toContainText('任务 · 处理中')
    await page.reload()
    await click('智能体')
    await click('在线体验')
    await expect(log).toContainText('任务 · 处理中')
    const latestOperation = () =>
      calls.findLast((method) => method !== 'agent/getAuthenticatedExtendedCard')
    expect(latestOperation()).toBe('message/stream')
    // 页面重载沿用服务端连接。实际断开上游后才需要查询和重订阅。
    server.closeAllConnections()
    await expect.poll(latestOperation, { timeout: 10000 }).toBe('tasks/resubscribe')
    await click('取消任务')
    await expect(log).toContainText('任务 · 已取消')
    expect(calls).toContain('tasks/get')
    expect(calls).toContain('tasks/cancel')
    expect(calls.filter((method) => method === 'message/stream')).toHaveLength(3)
    const records = await (await page.request.get(root + '/invocations')).json()
    expect(records.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: 'SendStreamingMessage',
          targetId: id,
          status: 'OK',
          upstreamVersion: '0.3.0',
        }),
        expect.objectContaining({ method: 'CancelTask', targetId: id, status: 'OK' }),
      ]),
    )
    expect(JSON.stringify(records).includes(token)).toBe(false)
  } finally {
    if (path) await page.request.delete(path, { headers })
    await page.request.delete(root + '/me/key', { headers })
    server.close()
    server.closeAllConnections()
  }
})
