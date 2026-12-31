import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createServer as httpsServer } from 'node:https'
import { identity } from '../../packages/a2a/test/identity.js'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'
import { register } from './signup.js'

const origin = 'http://127.0.0.1:5261'
const url = origin + '/rpc'
const cardUrl = origin + '/card'
const tokenUrl = origin + '/token'
const extendedUrl = origin + '/extended'
const web = { 'X-Shunhua': 'web' }
const securitySchemes = {
  key: { apiKeySecurityScheme: { location: 'header', name: 'X-Dept-Key' } },
  basic: { httpAuthSecurityScheme: { scheme: 'basic' } },
  oauth: {
    oauth2SecurityScheme: {
      flows: { clientCredentials: { tokenUrl, scopes: { read: '读取', admin: '管理' } } },
    },
  },
}
const securityRequirements = [
  { schemes: { key: {}, basic: {} } },
  { schemes: { oauth: { list: ['read'] } } },
]
const card = {
  name: '资料查询',
  version: '1',
  description: '为团队检索共享资料',
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  supportedInterfaces: [{ protocolVersion: '1.0', protocolBinding: 'JSONRPC', url }],
  capabilities: {},
  securitySchemes,
  securityRequirements,
  skills: [
    { id: 'read', name: '检索', description: '资料检索', tags: ['查询'] },
    {
      id: 'edit',
      name: '改写',
      description: '管理资料',
      tags: ['管理'],
      securityRequirements: [{ schemes: { oauth: { list: ['admin'] } } }],
    },
  ],
}

test('桌面接入组合认证，独立卡片授权，OAuth 轮换、隔离和失败诊断', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(85000)
  const apiKey = randomUUID(),
    password = randomUUID(),
    clientSecret = randomUUID(),
    readKey = randomUUID()
  const basic = 'Basic ' + Buffer.from('service:' + password).toString('base64')
  let extended = false,
    tokens = 0,
    calls = 0,
    badRoute = false,
    token = '',
    deny = 0,
    echo = false
  const server = createServer(async (req, res) => {
    const authorization = req.headers.authorization
    const key = req.headers['x-dept-key']
    const json = (value: unknown) => res.end(JSON.stringify(value))
    res.setHeader('content-type', 'application/json')
    if (req.headers.cookie || authorization?.includes('shu_')) badRoute = true
    if (req.method === 'OPTIONS') {
      if (authorization || key) badRoute = true
      return res.writeHead(401).end()
    }
    if (req.url === '/card') {
      if (authorization || key) badRoute = true
      if (extended) {
        if (req.headers['x-read'] !== readKey) return res.writeHead(401).end()
        return json({
          ...card,
          capabilities: { extendedAgentCard: true },
          securitySchemes: { basic: securitySchemes.basic },
          securityRequirements: [{ schemes: { basic: {} } }],
          supportedInterfaces: [{ ...card.supportedInterfaces[0], url: extendedUrl }],
        })
      }
      return json(card)
    }
    if (req.headers['x-read']) badRoute = true
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.url === '/token') {
      const form = new URLSearchParams(body)
      const credentials = authorization?.startsWith('Basic ')
        ? Buffer.from(authorization.slice(6), 'base64')
            .toString()
            .split(':')
            .map((value) => decodeURIComponent(value.replaceAll('+', ' ')))
        : [form.get('client_id'), form.get('client_secret')]
      if (
        key ||
        credentials[0] !== 'gateway' ||
        credentials[1] !== clientSecret ||
        form.get('scope') !== 'read' ||
        form.get('grant_type') !== 'client_credentials'
      )
        return res.writeHead(401).end()
      tokens++
      token = randomUUID()
      return json({ token_type: 'Bearer', expires_in: 120, access_token: token, scope: 'read' })
    }
    const { id, method } = JSON.parse(body)
    if (req.url === '/extended') {
      if (key || authorization !== basic || method !== 'GetExtendedAgentCard')
        return res.writeHead(401).end()
      return json({ id, jsonrpc: '2.0', result: card })
    }
    calls++
    if (
      extended
        ? authorization !== 'Bearer ' + token || key
        : authorization !== basic || key !== apiKey
    )
      badRoute = true
    if (deny) return res.writeHead(deny).end()
    return json({
      jsonrpc: '2.0',
      id,
      result: {
        message: {
          messageId: randomUUID(),
          role: 'ROLE_AGENT',
          parts: [{ text: echo ? token : '已检索' }],
        },
      },
    })
  }).listen(5261, '127.0.0.1')
  await once(server, 'listening')
  let path = ''
  try {
    await register(page, {
      name: '服务负责人',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const post = (path: string, data: unknown) => page.request.post(path, { data, headers: web })
    const { id: space } = await (await post('/api/spaces', { name: '认证研发组' })).json()
    const base = '/api/spaces/' + space
    const registry = base + '/registry'
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto('/workspace')
    await click('认证研发组')
    await click('智能体')
    await click('接入智能体')
    await click('已支持 A2A')
    await page.getByLabel('Agent Card URL').fill(cardUrl)
    await click('读取卡片')
    await expect(page.getByLabel('参数名称')).toHaveValue('X-Dept-Key')
    const methods = page.getByRole('combobox', { name: '服务端认证' })
    await methods.click()
    const declared = page.getByRole('group', { name: '卡片声明' })
    await declared.getByRole('option', { name: /OAuth 2.0.*read/ }).click()
    await expect(page.getByLabel('Token URL')).toHaveValue(tokenUrl)
    await expect(page.getByLabel('Client Secret')).toBeDisabled()
    await page.getByLabel(/我已核对并放行此回环地址/).check()
    await page.getByLabel('Client ID').fill('gateway')
    await page.getByLabel('Client Secret').fill(clientSecret)
    await methods.evaluate((el) => el.closest('fieldset')?.scrollIntoView({ block: 'start' }))
    await page.screenshot({ path: 'output/auth/oauth.png' })
    await click('验证配置')
    await expect(page.getByText('配置验证通过。', { exact: false })).toBeVisible()
    expect(tokens).toBe(1)
    expect(calls).toBe(0)
    tokens = 0
    await methods.click()
    await declared.getByRole('option', { name: /X-Dept-Key/ }).click()
    await page.getByLabel('上游 API Key').fill(apiKey)
    await page.getByLabel('上游用户名').fill('service')
    await page.getByLabel('上游密码').fill(password)
    await page
      .getByLabel('服务端认证', { exact: true })
      .evaluate((element) => element.closest('fieldset')?.scrollIntoView({ block: 'start' }))
    await page.screenshot({ path: 'output/auth/credentials.png' })
    await click('验证配置')
    await expect(page.getByText('配置验证通过。', { exact: false })).toBeVisible()
    expect(calls).toBe(0)
    await page
      .getByRole('button', { name: '验证配置', exact: true })
      .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: 'output/auth/combined.png' })
    await click('接入 Server')
    await expect(page.locator('article')).toContainText('资料查询')
    const [{ id, skills }] = await (await page.request.get(base + '/agents')).json()
    path = registry + '/' + id
    expect(skills).toEqual(['检索'])
    expect((await (await page.request.get(path + '/card')).json()).card.skills).toHaveLength(2)
    await post(base + '/me/key', {})
    const { key } = await (await post(base + '/me/key/reveal', {})).json()
    const gateway = '/spaces/' + space + '/agents/' + id + '/'
    const headers = { Authorization: 'Bearer ' + key, 'A2A-Version': '1.0' }
    const invoke = async () =>
      (
        await page.request.post(gateway, {
          headers,
          data: {
            jsonrpc: '2.0',
            id: 1,
            method: 'SendMessage',
            params: {
              message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: '查询' }] },
            },
          },
        })
      ).text()
    expect(await invoke()).toContain('已检索')
    const update = (upstream: unknown) => post(path + '/sync', { upstream })
    const header = { type: 'apiKey', name: 'X-Dept-Key', location: 'header', value: apiKey }
    expect((await update({ mode: 'configured', url, factors: [header] })).status()).toBe(400)
    expect(
      (
        await update({ mode: 'configured', url, factors: [header, { ...header, name: 'Host' }] })
      ).status(),
    ).toBe(400)
    extended = true
    const oauth = { type: 'oauth2', tokenUrl, clientId: 'gateway', clientSecret, scopes: ['read'] }
    const config = {
      mode: 'configured',
      url,
      cardUrl,
      extendedUrl,
      factors: [oauth],
      cardFactors: [{ ...header, name: 'X-Read', value: readKey }],
      extendedFactors: [{ type: 'basic', username: 'service', password }],
    }
    expect((await update({ ...config, factors: [{ ...oauth, scopes: [] }] })).status()).toBe(400)
    expect((await update(config)).ok()).toBeTruthy()
    const responses = await Promise.all([invoke(), invoke(), invoke()])
    expect(tokens).toBe(1)
    expect(responses.every((r) => r.includes('已检索'))).toBe(true)
    const readAgent = async () => (await (await page.request.get(registry)).json())[0]
    expect((await readAgent()).tokenExpiresAt).toBeTruthy()
    deny = 403
    expect(await invoke()).toContain('403')
    expect((await readAgent()).health.lastCall.failure).toBe('UPSTREAM_DENIED')
    const before = calls
    deny = 401
    await invoke()
    expect((await readAgent()).health.lastCall.failure).toBe('AUTH')
    expect(calls).toBe(before + 1)
    expect(tokens).toBe(1)
    deny = 0
    expect(await invoke()).toContain('已检索')
    expect(tokens).toBe(2)
    echo = true
    const reflected = await invoke()
    expect(reflected).toContain('"error"')
    const records = base + '/invocations'
    const list = await (await page.request.get(records)).json()
    const outputs = [
      reflected,
      JSON.stringify(await readAgent()),
      JSON.stringify(list),
      await (await page.request.get(gateway + '.well-known/agent-card.json', { headers })).text(),
    ]
    for (const item of list.items)
      outputs.push(await (await page.request.get(records + '/' + item.id)).text())
    expect(
      [token, key, clientSecret, readKey, apiKey, password, basic].some((secret) =>
        outputs.some((x) => x.includes(secret)),
      ),
    ).toBe(false)
    expect(badRoute).toBe(false)
    expect((await page.request.delete(path + '/server/auth', { headers: web })).ok()).toBeTruthy()
    expect((await readAgent()).syncedAt).toBeNull()
  } finally {
    if (path) await page.request.delete(path, { headers: web })
    server.close()
  }
})

test('桌面端以真实双向 TLS 读取受保护卡片、验证业务连接和轮换证书', async ({ page }) => {
  test.skip(
    !!process.env.WEB_URL || spawnSync('openssl', ['version'], { windowsHide: true }).status !== 0,
    '本机 OpenSSL 和受控 HTTPS 地址',
  )
  test.setTimeout(60000)
  const host = 'https://127.0.0.1:5262'
  const ca = identity('127.0.0.1')
  const first = identity('client-one')
  const second = identity('client-two')
  const seen: string[] = []
  const protectedCard = {
    ...card,
    name: '证书服务',
    supportedInterfaces: [{ ...card.supportedInterfaces[0], url: host + '/rpc' }],
    skills: [],
    securitySchemes: { client: { mtlsSecurityScheme: {} } },
    securityRequirements: [{ schemes: { client: {} } }],
  }
  const server = httpsServer(
    { ...ca, ca: first.cert + second.cert, requestCert: true, rejectUnauthorized: true },
    async (req, res) => {
      res.setHeader('Content-Type', 'application/json')
      if (req.method === 'GET') return res.end(JSON.stringify(protectedCard))
      if (req.method === 'OPTIONS') return res.writeHead(204).end()
      let body = ''
      for await (const chunk of req) body += chunk
      const { CN } = (req.socket as import('node:tls').TLSSocket).getPeerCertificate().subject
      seen.push(typeof CN === 'string' ? CN : '')
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: JSON.parse(body).id,
          result: { tasks: [], nextPageToken: '', totalSize: 0, pageSize: 1 },
        }),
      )
    },
  ).listen(5262, '127.0.0.1')
  await once(server, 'listening')
  let path = ''
  try {
    await register(page, {
      name: '维护员',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const post = (path: string, data: unknown) => page.request.post(path, { data, headers: web })
    const { id: space } = await (await post('/api/spaces', { name: '内网证书组' })).json()
    const base = '/api/spaces/' + space
    const registry = base + '/registry'
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.goto('/workspace')
    await click('内网证书组')
    await click('智能体')
    await click('接入智能体')
    await click('已支持 A2A')
    await page.getByLabel('Agent Card URL').fill(host + '/card')
    const method = page.getByRole('combobox', { name: '服务端认证' })
    await method.click()
    await page.getByRole('option', { name: 'mTLS' }).click()
    const upload = (label: RegExp, name: string, pem: string) =>
      page
        .getByLabel(label)
        .setInputFiles({ name, mimeType: 'application/x-pem-file', buffer: Buffer.from(pem) })
    await upload(/客户端证书链/, 'client.crt', first.cert)
    await upload(/客户端私钥/, 'client.key', first.key)
    await upload(/受信任 CA/, 'ca.pem', ca.cert)
    await expect(page.getByText('已载入 PEM')).toHaveCount(3)
    await page.getByLabel('读取初始卡片时复用业务凭证').check()
    await click('读取卡片')
    await click('验证配置')
    await expect(page.getByText('配置验证通过。', { exact: false })).toBeVisible()
    expect(seen).toHaveLength(0)
    await method.evaluate((el) => el.closest('fieldset')?.scrollIntoView({ block: 'start' }))
    await page.screenshot({ path: 'output/auth/mtls.png' })
    await click('接入 Server')
    await expect(page.locator('article')).toContainText('证书服务')
    const [agent] = await (await page.request.get(registry)).json()
    path = registry + '/' + agent.id
    expect(agent.certificateExpiresAt).toBeTruthy()
    await post(base + '/me/key', {})
    const { key } = await (await post(base + '/me/key/reveal', {})).json()
    const invoke = async () =>
      page.request.post('/spaces/' + space + '/agents/' + agent.id + '/', {
        headers: { Authorization: 'Bearer ' + key, 'A2A-Version': '1.0' },
        data: { jsonrpc: '2.0', id: 1, method: 'ListTasks', params: {} },
      })
    await invoke()
    const update = (cert: string, key: string) =>
      post(path + '/sync', {
        upstream: {
          mode: 'configured',
          url: host + '/rpc',
          cardUrl: host + '/card',
          factors: [{ type: 'mtls', cert, key, ca: ca.cert }],
        },
      })
    expect((await update(second.cert, first.key)).status()).toBe(400)
    expect((await update(second.cert, second.key)).ok()).toBe(true)
    await invoke()
    expect(seen).toEqual(['client-one', 'client-two'])
  } finally {
    if (path) await page.request.delete(path, { headers: web })
    server.close()
  }
})
