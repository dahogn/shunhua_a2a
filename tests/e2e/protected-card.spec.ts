import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'
import { protectedCard as cardUrl, extendedRpc, businessRpc } from './card-source.js'
import { register } from './signup.js'

test('受保护卡片、扩展技能与业务授权按空间隔离，降权更新表单，交接保留凭证', async ({
  page,
  browser,
}) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(60000)
  const high = randomUUID(),
    low = randomUUID()
  const base = { id: 'read', name: '读取', description: '基础查询', tags: ['查询'] }
  const extra = {
    id: 'deep',
    name: '深度分析',
    description: '分析资料',
    tags: ['特权'],
    examples: ['分析测试样本'],
    inputModes: ['application/json'],
    metadata: { account: '私有账号' },
  }
  const extensions = [
    {
      uri: 'https://a2a-protocol.org/extensions/media-type-schemas/v1',
      params: {
        schemas: [
          {
            mediaType: 'application/json',
            schema: {
              type: 'object',
              properties: { sample: { type: 'string', title: '授权样本' } },
            },
          },
        ],
        account: '私有账号',
      },
    },
  ]
  const endpoint = {
    protocolVersion: '1.0',
    protocolBinding: 'JSONRPC',
    url: extendedRpc,
    tenant: 'private-tenant',
  }
  const initial = {
    name: '文献服务',
    version: '1',
    description: '授权测试',
    skills: [base],
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    capabilities: { extendedAgentCard: true },
    supportedInterfaces: [endpoint],
    securitySchemes: { privateAuth: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
    securityRequirements: [{ schemes: { privateAuth: {} } }],
  }
  const calls: string[] = []
  let reflected = false
  let rpc = businessRpc
  let leaked = false
  const prefix = new URL('.', cardUrl).pathname
  const server = createServer(async (req, res) => {
    if (!req.url?.startsWith(prefix)) return res.writeHead(404).end()
    const auth = req.headers.authorization
    const scope = !auth
      ? 'anon'
      : auth === 'Bearer ' + high
        ? 'high'
        : auth === 'Bearer ' + low
          ? 'low'
          : 'wrong'
    if (req.headers.cookie || req.headers['x-shunhua'] || auth?.includes('shu_')) leaked = true
    res.setHeader('Content-Type', 'application/json')
    let body = ''
    for await (const chunk of req) body += chunk
    const { id, method = req.method, params } = JSON.parse(body || '{}')
    calls.push([req.url.slice(prefix.length - 1), method, scope].join(' '))
    if (method === 'OPTIONS') return res.end()
    if (scope === 'anon' || scope === 'wrong')
      return res.writeHead(401).end(JSON.stringify({ auth }))
    if (method === 'GET') return res.end(JSON.stringify(initial))
    if (
      method === 'GetExtendedAgentCard' &&
      (params?.tenant !== endpoint.tenant || req.headers['a2a-version'] !== '1.0')
    )
      return res.writeHead(400).end()
    const result =
      method === 'ListTasks'
        ? { tasks: [] }
        : {
            ...initial,
            protocolVersion: '0.3.0',
            url: extendedRpc,
            additionalInterfaces: [{ url: extendedRpc, transport: 'JSONRPC' }],
            supportedInterfaces: [{ ...endpoint, url: rpc }],
            account: '私有账号',
            description: reflected ? auth : '授权后的服务',
            capabilities: { extensions: scope === 'high' ? extensions : [] },
            skills: scope === 'high' ? [base, extra] : [base],
          }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  }).listen(Number(new URL(cardUrl).port), '127.0.0.1')
  await once(server, 'listening')
  const headers = { 'X-Shunhua': 'web' }
  const post = (path: string, data: unknown) => page.request.post(path, { headers, data })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  let path = ''
  try {
    const email = randomUUID() + '@example.test'
    const { user } = await (
      await register(page, {
        name: '负责人',
        email,
        password: randomUUID(),
      })
    ).json()
    const { id: space } = await (await post('/api/spaces', { name: '受保护服务' })).json()
    const root = '/api/spaces/' + space
    const registry = root + '/registry'
    const agents = root + '/agents'
    const upstream = {
      mode: 'bearer',
      cardUrl,
      token: high,
      extendedUrl: extendedRpc,
      url: businessRpc,
    }
    const wrong = randomUUID()
    const denied = await post(registry + '/preview', {
      cardUrl,
      upstream: { ...upstream, token: wrong },
    })
    expect(denied.status()).toBe(400)
    expect((await denied.text()).includes(wrong)).toBe(false)
    expect(calls).toEqual(['/card GET wrong'])
    expect(
      (await post(registry, { cardUrl, upstream: { ...upstream, cardUrl: businessRpc } })).status(),
    ).toBe(409)
    expect(calls).toHaveLength(1)
    await page.goto('/workspace')
    await click('受保护服务')
    await click('智能体')
    await click('接入智能体')
    await click('已支持 A2A')
    await page.getByLabel('Agent Card URL').fill(cardUrl)
    await click('读取卡片')
    await expect(page.getByRole('alert')).toContainText('初始卡片需要认证')
    await page.getByRole('combobox', { name: '服务端认证' }).click()
    await page
      .getByRole('group', { name: '手动配置' })
      .getByRole('option', { name: 'Bearer Token' })
      .click()
    await page.getByLabel('上游 Bearer 令牌').fill(high)
    await page.getByLabel('读取初始卡片时发送令牌').check()
    await click('读取卡片')
    await expect(page.getByRole('button', { name: '授权并读取扩展卡片' })).toBeVisible()
    await expect(page.getByRole('button', { name: '接入 Server' })).toBeDisabled()
    expect(calls.slice(1)).toEqual(['/card GET anon', '/card GET high'])
    await click('授权并读取扩展卡片')
    await expect(page.getByRole('dialog')).toContainText('深度分析')
    await expect(page.getByRole('dialog')).toContainText(businessRpc)
    await click('接入 Server')
    await expect(page.locator('article')).toContainText('深度分析')
    const [{ id }] = await (await page.request.get(agents)).json()
    path = registry + '/' + id
    const detail = agents + '/' + id
    const sync = (data = {}) => post(path + '/sync', data)
    await post(root + '/me/key', {})
    const { key } = await (await post(root + '/me/key/reveal', {})).json()
    const auth = { Authorization: 'Bearer ' + key, 'A2A-Version': '1.0' }
    const gateway = '/spaces/' + space + '/agents/' + id + '/'
    const verify = async (full: boolean) => {
      const listing = await (
        await page.request.get(agents + '?q=' + encodeURIComponent('特权'))
      ).json()
      expect(listing).toHaveLength(full ? 1 : 0)
      const snapshot = await (await page.request.get(detail)).json()
      const proxy = await (
        await page.request.get(gateway + '.well-known/agent-card.json', { headers: auth })
      ).json()
      expect(proxy).toEqual(snapshot.card)
      expect(proxy.skills.map((s: typeof base) => s.id)).toEqual(full ? ['read', 'deep'] : ['read'])
      const output = JSON.stringify([snapshot, proxy, listing])
      expect(output.includes('授权样本')).toBe(full)
      expect(snapshot.forms).toHaveLength(full ? 1 : 0)
      expect(output).not.toMatch(/5194|private-tenant|privateAuth|私有账号|additionalInterfaces/)
      expect([high, low, key].some((secret) => output.includes(secret))).toBe(false)
      await click('在线体验')
      const dialog = page.getByRole('dialog', { name: /在线体验/ })
      await click('能力与示例')
      const examples = page.getByRole('dialog', { name: '能力与示例' })
      await expect(examples).toContainText('基础查询')
      await expect(examples.getByText('分析测试样本')).toHaveCount(full ? 1 : 0)
      await expect(examples.getByText(/application\/json/)).toHaveCount(full ? 1 : 0)
      await page.keyboard.press('Escape')
      await expect(examples).toBeHidden()
      await expect(dialog).toBeVisible()
      if (full) {
        await click('添加 JSON')
        await expect(dialog.getByLabel('授权样本')).toBeVisible()
      } else {
        await expect(dialog.getByLabel('授权样本')).toHaveCount(0)
        await expect(dialog.getByRole('button', { name: '添加 JSON' })).toHaveCount(0)
      }
      await click('关闭')
    }
    expect((await post(detail + '/check', {})).ok()).toBe(true)
    expect((await (await page.request.get(detail)).json()).health.card).toBe('OK')
    expect(calls).toContain('/rpc OPTIONS anon')
    expect(calls.filter((c) => c.includes('GetExtendedAgentCard')).length).toBeGreaterThanOrEqual(3)
    expect(
      calls.every(
        (c) =>
          c.startsWith('/card GET ') ||
          c === '/rpc OPTIONS anon' ||
          c === '/discovery GetExtendedAgentCard high',
      ),
    ).toBe(true)
    expect((await (await page.request.get(root + '/invocations')).json()).total).toBe(0)
    await verify(true)
    reflected = true
    const echo = await post(path + '/preview', { cardUrl })
    expect(echo.status()).toBe(400)
    expect((await echo.text()).includes(high)).toBe(false)
    reflected = false
    const beforeChange = calls.length
    endpoint.tenant = 'other-tenant'
    expect((await sync()).status()).toBe(409)
    expect((await post(detail + '/check', {})).ok()).toBe(true)
    expect((await (await page.request.get(detail)).json()).health.card).toBe('CHANGED')
    const pending = (await (await page.request.get(detail + '/changes')).json()).items[0]
    expect(pending).toMatchObject({
      kind: 'changed',
      syncedAt: null,
      risky: true,
      differences: [{ field: 'endpoint' }],
    })
    expect(JSON.stringify(pending)).not.toMatch(/other-tenant|private-tenant|127\.0\.0\.1/)
    expect(calls.slice(beforeChange).some((call) => call.includes('GetExtendedAgentCard'))).toBe(
      false,
    )
    endpoint.tenant = 'private-tenant'
    endpoint.url = businessRpc
    expect((await sync()).status()).toBe(409)
    expect(calls).not.toContain('/rpc GetExtendedAgentCard high')
    endpoint.url = extendedRpc
    rpc = extendedRpc
    expect((await sync()).status()).toBe(409)
    rpc = businessRpc
    expect((await sync({ upstream: { ...upstream, token: low } })).ok()).toBe(true)
    await page.reload()
    await click('智能体')
    await expect(page.getByRole('article')).toContainText('读取')
    await expect(page.getByRole('article')).not.toContainText('深度分析')
    await verify(false)
    expect(
      (
        await page.request.post(gateway, {
          headers: auth,
          data: {
            id: 1,
            method: 'ListTasks',
            jsonrpc: '2.0',
            params: {},
          },
        })
      ).ok(),
    ).toBe(true)
    expect(calls).toContain('/rpc ListTasks low')
    // 同一服务在另一个空间保留独立的高权限配置。两个身份都由临时成员创建。
    const admin = await browser.newPage()
    try {
      await register(admin, {
        name: '接管人',
        email: randomUUID() + '@example.test',
        password: randomUUID(),
      })
      const manage = (url: string, data = {}) => admin.request.post(url, { headers, data })
      const other = (await (await manage('/api/spaces', { name: '交接测试' })).json()).id
      const area = '/api/spaces/' + other
      const invitation = await (await manage(area + '/invitations', { email })).json()
      expect((await post(area + '/invitations/' + invitation.id + '/accept', {})).ok()).toBe(true)
      const add = async (data: object) => (await (await post(area + '/registry', data)).json()).id
      const target = await add({ cardUrl, upstream })
      const caller = await add({ name: '临时调用方' })
      const client = area + '/registry/' + caller
      const service = area + '/registry/' + target
      expect(target).not.toBe(id)
      expect((await post(client + '/key', {})).ok()).toBe(true)
      const old = (await (await post(client + '/key/reveal', {})).json()).key
      const invoke = (token: string, url = '/spaces/' + other + '/agents/' + target + '/') =>
        page.request.post(url, {
          headers: { 'A2A-Version': '1.0', Authorization: 'Bearer ' + token },
          data: { id: 1, method: 'ListTasks', jsonrpc: '2.0', params: {} },
        })
      expect((await invoke(old, gateway)).status()).toBe(403)
      expect((await invoke(key)).status()).toBe(403)
      expect((await admin.request.delete(area + '/members/' + user.id, { headers })).ok()).toBe(
        true,
      )
      expect((await page.request.get(area + '/agents')).status()).toBe(403)
      expect((await post(service + '/sync', {})).status()).toBe(403)
      expect((await post(client + '/key/reveal', {})).status()).toBe(403)
      expect((await (await invoke(old)).json()).result.tasks).toEqual([])
      expect(calls).toContain('/rpc ListTasks high')
      for (const entity of [client, service])
        expect((await manage(entity + '/takeover')).ok()).toBe(true)
      expect((await manage(client + '/key/reveal')).status()).toBe(404)
      expect((await manage(service + '/sync')).ok()).toBe(true)
      expect((await manage(client + '/key')).ok()).toBe(true)
      const rotated = (await (await manage(client + '/key/reveal')).json()).key
      expect((await invoke(old)).status()).toBe(401)
      expect((await (await invoke(rotated)).json()).result.tasks).toEqual([])
      expect((await (await invoke(key, gateway)).json()).result.tasks).toEqual([])
      const { items } = await (await admin.request.get(area + '/invocations')).json()
      expect(items).toHaveLength(2)
      for (const row of items)
        expect(row).toMatchObject({
          spaceId: other,
          caller: 'agent:' + caller,
          targetId: target,
          status: 'OK',
        })
      for (const entity of [client, service]) await admin.request.delete(entity, { headers })
    } finally {
      await admin.close()
    }
    expect(leaked).toBe(false)
    expect((await page.request.delete(path + '/server/auth', { headers })).ok()).toBe(true)
    expect((await page.request.get(detail)).status()).toBe(404)
    expect(
      (await page.request.get(gateway + '.well-known/agent-card.json', { headers: auth })).status(),
    ).toBe(404)
    expect((await (await page.request.get(registry)).json())[0].skills).toEqual([])
  } finally {
    if (path) await page.request.delete(path, { headers })
    server.close()
  }
})
