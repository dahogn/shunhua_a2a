import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { parseSseStream } from '@a2a-js/sdk'
import { register } from './signup.js'
import { rejectedServer } from './card-source.js'
import { email, folder, cardUrl as source } from '../../lab/roles.ts'

const cardUrl = source('reader')
const headers = { 'X-Shunhua': 'web' }
const web = { ...headers, 'A2A-Version': '1.0' }
let session: Awaited<ReturnType<ReturnType<Page['context']>['cookies']>> | undefined
async function owner(page: Page) {
  const origin = new URL(process.env.WEB_URL ?? 'http://127.0.0.1:5191')
  if (!['127.0.0.1', 'localhost'].includes(origin.hostname))
    throw new Error('集群账号仅用于本地验收')
  if (session) await page.context().addCookies(session)
  else {
    const password = readFileSync(folder + '/password', 'utf8').trim()
    const reply = await page.request.post('/api/auth/sign-in/email', {
      headers,
      maxRedirects: 0,
      data: { email, password },
    })
    expect(reply.ok()).toBe(true)
    session = await page.context().cookies()
  }
  const { space, id } = JSON.parse(readFileSync(folder + '/reader/config', 'utf8'))
  return { space, id, user: (await (await page.request.get('/api/me')).json()).user }
}

test('独立身份发现服务，网关隔离上游凭证并即时撤权', async ({ page, baseURL }) => {
  test.setTimeout(60000)
  const signup = await register(page, {
    name: '开发者',
    email: randomUUID() + '@example.test',
    password: randomUUID(),
  })
  expect(signup.ok()).toBeTruthy()
  const manage = async (path: string, data?: unknown, method = 'POST', status?: number) => {
    const response = await page.request.fetch('/api/' + path, { method, headers, data })
    if (status) {
      expect(response.status()).toBe(status)
      return
    }
    expect(response.ok(), path + ' ' + response.status()).toBeTruthy()
    return response.json().catch(() => null)
  }
  const a = (await manage('spaces', { name: '实验室' })).id
  const b = (await manage('spaces', { name: '课程' })).id
  const labKey = 'spaces/' + a + '/me/key'
  const courseKey = 'spaces/' + b + '/me/key'
  await page.goto('/workspace')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('实验室')
  await click('智能体')
  await expect(page.getByRole('link', { name: '接入指南' })).toHaveAttribute(
    'href',
    '/docs/guides/existing-agents/',
  )
  await click('开发者设置')
  await expect(page.getByText(/已支持 A2A → 发起调用 · Client/)).toBeVisible()
  await expect(page.getByRole('link', { name: '调用身份' })).toHaveAttribute(
    'href',
    '/docs/platform/identity/',
  )
  await expect(page.locator('pre').first()).toContainText('/spaces/' + a + '/agents')
  await click('创建密钥')
  const lifetime = page.getByRole('dialog', { name: '创建 API Key' })
  await expect(lifetime.getByRole('radio', { name: '90 天' })).toBeChecked()
  await lifetime.getByRole('radio', { name: '7 天' }).check()
  await lifetime.screenshot({ path: test.info().outputPath('lifetime.png') })
  await click('确认创建')
  const reveal = async (agent = false) => {
    const scope = agent ? page.getByRole('row').filter({ hasText: '写作助手' }) : page
    const click = (name: string) => scope.getByRole('button', { name, exact: true }).click()
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    if (!agent) await expect(page.getByText(/最后使用/)).toBeVisible()
    await click('查看密钥')
    const secret = await page.locator('code.select-all').innerText()
    await click('隐藏密钥')
    await expect(page.locator('code.select-all')).toHaveCount(0)
    await click('查看密钥')
    expect((await page.locator('code.select-all').innerText()) === secret).toBe(true)
    await click('隐藏密钥')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await click('复制密钥')
    await expect(page.getByText('已复制')).toBeVisible()
    expect((await page.evaluate(() => navigator.clipboard.readText())) === secret).toBe(true)
    return secret
  }
  const personal = await reveal()
  const current = await manage(labKey, undefined, 'GET')
  expect(Date.parse(current.keyExpiresAt) - Date.parse(current.keyCreatedAt)).toBe(7 * 86400_000)
  await click('查看密钥')
  await expect(page.locator('code.select-all')).toBeVisible()
  await click('课程')
  await click('开发者设置')
  await expect(page.getByText('未签发密钥')).toBeVisible()
  await expect(page.locator('code.select-all')).toHaveCount(0)
  await expect(page.locator('pre').first()).toContainText('/spaces/' + b + '/agents')
  await click('创建密钥')
  await click('确认创建')
  const course = await reveal()
  expect(course !== personal).toBe(true)
  const registry = 'spaces/' + a + '/registry'
  const second = 'spaces/' + b + '/registry'
  await click('实验室')
  await click('接入智能体')
  const creation = page.getByRole('dialog', { name: '接入智能体' })
  await click('已支持 A2A')
  await expect(creation).toHaveCSS('width', '640px')
  await expect(creation).toHaveCSS('height', '600px')
  const serverTab = creation.getByRole('tab', { name: /Server/ })
  const clientTab = creation.getByRole('tab', { name: /Client/ })
  const submit = creation.locator('button[type=submit]')
  const cancel = creation.getByRole('button', { name: '取消' })
  const layout = () =>
    Promise.all([creation, serverTab, clientTab, cancel, submit].map((el) => el.boundingBox()))
  const before = await layout()
  await creation.getByLabel('Agent Card URL').fill('invalid')
  await creation.getByRole('combobox', { name: '服务端认证' }).click()
  await page.getByRole('option', { name: 'Bearer Token' }).click()
  await creation.getByLabel('上游 Bearer 令牌').fill('draft-token')
  await creation.getByRole('radio', { name: /Connector/ }).check()
  await expect(creation.getByLabel('上游 Bearer 令牌')).toBeDisabled()
  await expect(creation.getByLabel('上游 Bearer 令牌')).toBeHidden()
  await expect(creation.getByRole('button', { name: '完成并刷新' })).toBeEnabled()
  await creation.getByRole('radio', { name: '直接接入' }).check()
  await serverTab.press('ArrowRight')
  await expect(clientTab).toHaveAttribute('aria-selected', 'true')
  expect(await layout()).toEqual(before)
  const name = creation.getByLabel('智能体名称')
  const description = creation.getByLabel('智能体描述')
  await name.fill('写作助手')
  await description.fill('纯客户端')
  await serverTab.click()
  await expect(creation.getByLabel('上游 Bearer 令牌')).toHaveValue('draft-token')
  await clientTab.click()
  await expect(name).toHaveValue('写作助手')
  await expect(description).toHaveValue('纯客户端')
  await description.clear()
  const submitted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(registry))
  await click('创建 Client')
  expect((await submitted).postDataJSON()).toEqual({ name: '写作助手', description: '' })
  await expect(page.locator('article').getByText('Client', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '配置密钥', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '在线体验' })).toHaveCount(0)
  await expect(page.locator('article')).not.toContainText('检测')
  await click('管理')
  await expect(page.getByRole('dialog')).toContainText('添加 Server')
  await expect(page.getByRole('dialog')).toContainText('密钥状态 · 未签发')
  await click('管理密钥')
  const row = page.getByRole('row').filter({ hasText: '写作助手' })
  await expect(row).toBeFocused()
  await row.getByRole('button', { name: '创建密钥' }).click()
  await click('确认创建')
  const key = await reveal(true)
  await click('智能体')
  await expect(page.getByRole('article')).toContainText('Client')
  const [client] = await manage(registry, undefined, 'GET')
  // Research Lab 的协作工具按 UUID 校验目录中的智能体 ID。
  expect(client.id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
  expect(client).toMatchObject({ client: true, cardUrl: null })
  const target = await manage(registry, rejectedServer('reader'))
  const other = await manage(second, rejectedServer('reader'))
  expect(other.id).not.toBe(target.id)
  const agent = registry + '/' + client.id
  const service = registry + '/' + target.id
  expect(target).not.toHaveProperty('key')
  await manage(service + '/key', undefined, 'POST', 409)
  await manage(service + '/key/reveal', undefined, 'POST', 409)
  await manage(agent + '/client', undefined, 'POST', 409)
  await manage(second + '/' + client.id + '/key', undefined, 'POST', 404)
  await manage(second + '/' + target.id, { disabled: true }, 'PATCH', 404)
  await manage(second + '/' + other.id + '/client')
  await manage(second + '/' + other.id + '/key')
  const otherKey = (await manage(second + '/' + other.id + '/key/reveal')).key
  expect(client.keyPrefix === key.slice(0, 18)).toBeTruthy()
  expect(key.startsWith('shu_agent_')).toBeTruthy()
  expect(personal.startsWith('shu_user_')).toBeTruthy()
  expect((await page.request.post('/api/' + labKey)).status()).toBe(403)
  const get = (path: string, token: string) =>
    page.request.get(path, { headers: { Authorization: 'Bearer ' + token } })
  const base = (space: string) => '/spaces/' + space + '/agents'
  const rpc = (space: string) => base(space) + '/' + (space === a ? target.id : other.id) + '/'
  const card = rpc(a) + '.well-known/agent-card.json'
  const request = (method: string, params: unknown, space = a, token = key) =>
    fetch(baseURL + rpc(space), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'A2A-Version': '1.0',
        Authorization: 'Bearer ' + token,
        Cookie: 'session=must-not-leak',
        'X-Shunhua': 'web',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }),
    })
  const message = (text: string, extra = {}) => ({
    message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text }], ...extra },
  })
  expect((await page.request.get(card)).status()).toBe(401)
  expect(await (await get('/spaces', key)).json()).toEqual([{ id: a, name: '实验室' }])
  expect((await get(base(a), otherKey)).status()).toBe(403)
  expect((await get(rpc(b) + '.well-known/agent-card.json', key)).status()).toBe(403)
  expect((await request('GetTask', { id: randomUUID() }, b)).status).toBe(403)
  expect((await request('SendMessage', message('跨空间'), b)).status).toBe(403)
  expect((await (await get(base(a), key)).json()).map((row: { id: string }) => row.id)).toEqual([
    target.id,
  ])
  expect((await get(base(b), key)).status()).toBe(403)
  expect((await get(base(a), personal)).status()).toBe(200)
  expect((await manage(courseKey, undefined, 'GET')).keyUsedAt).toBeNull()
  expect(await (await get('/spaces', personal)).json()).toEqual([{ id: a, name: '实验室' }])
  expect(await (await get('/spaces', course)).json()).toEqual([{ id: b, name: '课程' }])
  expect((await get(base(b), personal)).status()).toBe(403)
  expect((await get(base(a), course)).status()).toBe(403)
  expect((await get(card, course)).status()).toBe(403)
  expect((await get(card, personal)).status()).toBe(200)
  await manage(agent + '/client', undefined, 'DELETE')
  expect((await get(card, key)).status()).toBe(401)
  await manage(agent + '/key/reveal', undefined, 'POST', 409)
  await manage(agent + '/client')
  expect((await get(card, key)).status()).toBe(200)
  expect((await request('SendMessage', message('跨空间'), b, personal)).status).toBe(403)
  expect((await request('GetTask', { id: randomUUID() }, b, personal)).status).toBe(403)
  const proxy = await (await get(card, key)).json()
  expect(proxy.supportedInterfaces).toEqual([
    { url: baseURL + rpc(a), protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
    { url: baseURL + rpc(a) + 'rest', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' },
    {
      url: expect.any(String),
      protocolBinding: 'GRPC',
      protocolVersion: '1.0',
      tenant: expect.stringContaining(a + '.'),
    },
  ])
  expect(proxy.securitySchemes.Bearer.httpAuthSecurityScheme.scheme).toBe('bearer')
  expect(JSON.stringify(proxy).includes(key)).toBe(false)
  await click('实验室')
  await click('调用拓扑')
  await page.getByRole('tab', { name: '通信记录' }).click()
  await expect(page.getByText('0 次调用')).toBeVisible()
  expect((await request('GetTask', { id: randomUUID() }, b, course)).status).toBe(200)
  const denied = await (await request('SendMessage', message('正文'))).json()
  expect(denied.error.message).toContain('上游认证失败')
  const personalReply = await (
    await request(
      'SendMessage',
      message('个人', {
        metadata: {
          nested: [
            {
              Authorization: 'Bearer private-secret',
              cookie: 'private-secret',
              api_key: 'private-secret',
              sessionId: 'private-secret',
            },
          ],
          data: 'Bearer private-secret',
          visible: '普通元数据',
        },
      }),
      a,
      personal,
    )
  ).json()
  expect(personalReply.error.message).toContain('上游认证失败')
  await expect(page.getByText('2 次调用', { exact: true })).toBeVisible()
  await expect(page.locator('.react-flow__node')).toHaveCount(3)
  await expect(page.locator('.react-flow__node').filter({ hasText: '写作助手' })).toContainText(
    '外部 Client',
  )
  await expect(page.getByRole('button', { name: /写作助手 → .*1 次调用 · 1 次异常/ })).toBeVisible()
  await expect(page.locator('.react-flow__node').filter({ hasText: '个人用户' })).toHaveCount(1)
  await expect(page.getByText(/上游认证失败/).last()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('roles.png') })
  await click('课程')
  await click('调用拓扑')
  await expect(page.getByText('0 次调用', { exact: true })).toBeVisible()
  await expect(page.getByText('暂无业务调用，可切换到协议视图')).toBeVisible()
  await page.getByRole('combobox', { name: '拓扑视图' }).click()
  await page.getByRole('option', { name: '协议视图' }).click()
  await expect(page.getByText('1 次调用', { exact: true })).toBeVisible()
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  await expect(page.getByText('写作助手')).toHaveCount(0)
  const readerNode = page.locator('.react-flow__node').filter({ hasText: '论文研读助手' })
  const position = await readerNode.evaluate((el) => el.style.transform)
  const id = randomUUID(),
    contextId = randomUUID()
  const peer = await manage(second, rejectedServer('review'))
  const downstream = await page.request.post(base(b) + '/' + peer.id + '/', {
    headers: { 'A2A-Version': '1.0', Authorization: 'Bearer ' + otherKey },
    data: { jsonrpc: '2.0', id: 9, method: 'GetTask', params: { id } },
  })
  expect(downstream.status()).toBe(200)
  await expect(page.getByText('2 次调用', { exact: true })).toBeVisible()
  await expect(page.locator('.react-flow__node')).toHaveCount(3)
  await expect(page.locator('.react-flow__node').filter({ hasText: '论文研读助手' })).toHaveCount(1)
  expect(await readerNode.evaluate((el) => el.style.transform)).toBe(position)
  await readerNode.click()
  const listPanel = page.getByRole('complementary', { name: '通信记录' })
  await expect(listPanel).toContainText('通信记录4')
  await expect(readerNode).toBeInViewport({ ratio: 0.999 })
  await expect(listPanel.getByRole('button').filter({ hasText: 'GetTask' })).toHaveCount(2)
  await page.screenshot({ path: test.info().outputPath('both.png') })
  await click('清除筛选')
  const otherCard = rpc(b) + '.well-known/agent-card.json'
  await manage(service, { disabled: true }, 'PATCH')
  expect((await get(card, key)).status()).toBe(404)
  expect((await get(otherCard, otherKey)).status()).toBe(200)
  await manage(service, { disabled: false }, 'PATCH')
  await manage(agent, { disabled: true }, 'PATCH')
  expect((await get(card, key)).status()).toBe(401)
  await manage(agent, { disabled: false }, 'PATCH')
  await manage(service, undefined, 'DELETE')
  await manage(agent + '/server', rejectedServer('reader'), 'PUT')
  const mine = await manage(registry, undefined, 'GET')
  expect(mine[0]).toMatchObject({ id: client.id, name: '论文研读助手', client: true, cardUrl })
  expect(JSON.stringify(mine).includes(key)).toBe(false)
  expect(mine[0].activeAt).toBeTruthy()
  expect(mine[0].keyUsedAt).toBeTruthy()
  expect((await manage(labKey, undefined, 'GET')).keyUsedAt).toBeTruthy()
  expect((await get(base(a), key)).status()).toBe(200)
  for (const [path, old] of [
    [agent + '/key', key],
    [labKey, personal],
  ]) {
    expect((await manage(path + '/reveal')).key === old).toBe(true)
    await manage(path)
    const next = (await manage(path + '/reveal')).key
    expect((await get('/spaces', old)).status()).toBe(401)
    expect((await get('/spaces', next)).status()).toBe(200)
    await manage(path, undefined, 'DELETE')
    await manage(path + '/reveal', undefined, 'POST', 404)
    expect((await get('/spaces', next)).status()).toBe(401)
  }
  expect((await get(base(b), course)).status()).toBe(200)
  expect((await get(otherCard, otherKey)).status()).toBe(200)
  await manage(courseKey, undefined, 'DELETE')
  for (const path of [agent, second + '/' + other.id, second + '/' + peer.id])
    await manage(path, undefined, 'DELETE')
  await click('实验室')
  await click('调用记录')
  await expect(page.getByText('Agent · 写作助手').first()).toBeVisible()
  await expect(page.getByText('个人 · 开发者').first()).toBeVisible()
  const { items: logs } = await manage('spaces/' + a + '/invocations', undefined, 'GET')
  expect(
    logs.some(
      (item: { caller: string; status: string; durationMs: number }) =>
        item.caller === 'agent:' + client.id && item.status === 'ERROR' && item.durationMs >= 0,
    ),
  ).toBeTruthy()
  expect(logs.every((item: { spaceId: string }) => item.spaceId === a)).toBeTruthy()
  for (const row of logs) {
    const { events } = await manage('spaces/' + a + '/invocations/' + row.id, undefined, 'GET')
    const agentCall = row.caller === 'agent:' + client.id
    expect(events.map((e: { direction: string }) => e.direction)).toEqual(['request', 'response'])
    expect(events[0].payload.params.message.parts[0].text).toBe(agentCall ? '正文' : '个人')
    expect(events[1].payload).toEqual(agentCall ? denied : personalReply)
    if (!agentCall)
      expect(events[0].payload.params.message.metadata).toMatchObject({
        visible: '普通元数据',
        nested: [
          {
            Authorization: '[已隐藏]',
            cookie: '[已隐藏]',
            api_key: '[已隐藏]',
            sessionId: '[已隐藏]',
          },
        ],
        data: '[已隐藏]',
      })
    for (const secret of [key, personal, 'must-not-leak'])
      expect(JSON.stringify(events).includes(secret)).toBe(false)
  }
  for (const secret of [key, personal, '私密', '正文', contextId])
    expect(JSON.stringify(logs).includes(secret)).toBe(false)
})

test('真实集群的任务、上下文和列表按调用方隔离，支持续接和取消', async ({ page }) => {
  const { space, id: target } = await owner(page)
  const path = '/spaces/' + space + '/agents/' + target + '/'
  const key = (role: string) =>
    JSON.parse(readFileSync(folder + '/' + role + '/config', 'utf8')).key
  const send = async (method: string, params: unknown, role = 'search') => {
    const res = await page.request.post(path, {
      headers: { Authorization: 'Bearer ' + key(role), 'A2A-Version': '1.0' },
      data: { jsonrpc: '2.0', id: 7, method, params },
    })
    expect(res.status()).toBe(200)
    return res.json()
  }
  const message = (extra = {}) => ({
    message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: ' ' }], ...extra },
  })
  const task = (await send('SendMessage', message())).result.task
  expect(task.status.state).toBe('TASK_STATE_INPUT_REQUIRED')
  const { id, contextId } = task
  expect((await send('GetTask', { id })).result.id).toBe(id)
  for (const method of ['GetTask', 'SubscribeToTask', 'CancelTask'])
    expect((await send(method, { id }, 'data')).error.code).toBe(-32001)
  for (const extra of [
    { taskId: id },
    { contextId },
    { referenceTaskIds: [id] },
    { task_id: id },
    { context_id: contextId },
  ])
    expect((await send('SendMessage', message(extra), 'data')).error.code).toBe(-32001)
  const listed = async (role: string) =>
    (await send('ListTasks', {}, role)).result.tasks.map((t: { id: string }) => t.id)
  expect(await listed('search')).toContain(id)
  expect(await listed('data')).not.toContain(id)
  const pathLogs = '/api/spaces/' + space + '/invocations'
  const dataId = JSON.parse(readFileSync(folder + '/data/config', 'utf8')).id
  const { items } = await (
    await page.request.get(pathLogs, { params: { method: 'ListTasks', q: dataId } })
  ).json()
  const { events } = await (await page.request.get(pathLogs + '/' + items[0].id)).json()
  expect(events).toHaveLength(2)
  expect(events[1].payload.result.tasks.map((t: { id: string }) => t.id)).not.toContain(id)
  expect(JSON.stringify(events).includes(contextId)).toBe(false)
  expect((await send('SendMessage', message({ taskId: id, contextId }))).result.task.id).toBe(id)
  expect((await send('CancelTask', { id })).result.status.state).toBe('TASK_STATE_CANCELED')
})

test('桌面长页面滚动时侧栏账户始终可见', async ({ page }) => {
  await owner(page)
  await page.setViewportSize({ width: 1280, height: 540 })
  await page.goto('/workspace')
  await page.getByRole('button', { name: 'Research Lab', exact: true }).click()
  await page.getByRole('button', { name: '智能体', exact: true }).click()
  await expect(page.getByRole('article')).not.toHaveCount(0)
  const account = page.getByRole('button', { name: '账户菜单' })
  await expect(account).toBeInViewport({ ratio: 1 })
  const before = await account.boundingBox()
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  await expect(account).toBeInViewport({ ratio: 1 })
  expect(await account.boundingBox()).toEqual(before)
})

test('在线体验通过登录会话接收真实任务和流式补充请求', async ({ page, request }) => {
  test.setTimeout(90000)
  const { space, id, user } = await owner(page)
  const path = '/api/spaces/' + space + '/agents/' + id + '/playground'
  expect((await request.post(path, { headers: web })).status()).toBe(401)
  expect((await page.request.post(path)).status()).toBe(403)
  expect(
    (
      await page.request.post(path, { headers: { ...web, Origin: 'https://other.example' } })
    ).status(),
  ).toBe(403)
  await page.goto('/workspace')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Research Lab')
  await click('智能体')
  await page
    .locator('article')
    .filter({ hasText: '论文研读助手' })
    .getByRole('button', { name: '在线体验' })
    .click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '新对话' }).click()
  const send = async (text: string) => {
    const box = dialog.getByLabel('消息')
    await box.fill(text)
    await box.press('Enter')
  }
  await send('x'.repeat(16001))
  await expect(dialog.getByText('任务 · 等待补充输入')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '继续任务' })).toBeVisible()
  await expect(dialog.getByText(/原始请求与响应/)).toHaveCount(0)
  await click('任务详情')
  const raw = dialog.locator('pre')
  await expect(raw).toHaveCount(0)
  await dialog.getByText(/原始请求与响应/).click()
  await expect(raw.first()).toContainText('"method": "SendStreamingMessage"')
  await expect(raw.last()).toContainText('TASK_STATE_INPUT_REQUIRED')
  const frames = (await raw.allTextContents()).map((data) => JSON.parse(data))
  const task = frames[1].result.task
  const pathLogs = '/api/spaces/' + space + '/invocations'
  const latest = await (await page.request.get(pathLogs + '?method=SendStreamingMessage')).json()
  const entry = latest.items.find((r: { caller: string }) => r.caller === 'user:' + user.id)
  const { events } = await (await page.request.get(pathLogs + '/' + entry.id)).json()
  expect(events.map((e: { payload: unknown }) => e.payload)).toEqual(frames)
  expect(events.map((e: { sequence: number }) => e.sequence)).toEqual(frames.map((_, i) => i + 1))
  expect(events.at(-1).kinds).toContain('status')
  await click('关闭')
  const sync = page.waitForResponse(
    (r) => r.url().includes(path + '/conversations/') && r.request().method() === 'GET',
  )
  await page
    .locator('article')
    .filter({ hasText: '论文研读助手' })
    .getByRole('button', { name: '在线体验' })
    .click()
  expect(await (await sync).json()).toMatchObject({
    activeTaskId: task.id,
    taskState: 'TASK_STATE_INPUT_REQUIRED',
    execution: 'idle',
  })
  await expect(dialog.getByLabel('消息')).toBeEnabled()
  await expect(dialog.getByText('任务 · 等待补充输入')).toHaveCount(1)
  const next = page.waitForRequest((r) => r.url().endsWith(path))
  await send(process.env.LAB_LIVE ? '请解释“双盲”，用一句话。' : 'y'.repeat(16001))
  expect((await next).postDataJSON().params.message).toMatchObject({
    contextId: task.contextId,
    taskId: task.id,
  })
  if (process.env.LAB_LIVE) {
    await expect(dialog.getByText('任务 · 已完成')).toBeVisible({ timeout: 55000 })
    await expect(dialog.locator('section')).toContainText('双盲')
  } else {
    const turns = dialog.getByRole('log').getByRole('article')
    await expect(turns).toHaveCount(2)
    await expect(turns.first().getByText('已回复')).toBeVisible()
    await expect(turns.last().getByText('任务 · 等待补充输入')).toBeVisible()
    await expect(dialog.getByText('任务 · 等待补充输入')).toHaveCount(1)
    await turns.last().getByRole('button', { name: '任务详情' }).click()
    await turns
      .last()
      .getByText(/原始请求与响应/)
      .click()
    await expect(raw.last()).toContainText('TASK_STATE_INPUT_REQUIRED')
  }
  expect(await dialog.innerText()).not.toMatch(/shu_(agent|user)_|cookie|authorization/i)
  await click('新对话')
  await expect(raw).toHaveCount(0)
  const { items: logs } = await (
    await page.request.get('/api/spaces/' + space + '/invocations')
  ).json()
  expect(
    logs.some(
      (row: { caller: string; method: string }) =>
        row.caller === 'user:' + user.id && row.method === 'SendStreamingMessage',
    ),
  ).toBe(true)
  expect(JSON.stringify(logs)).not.toMatch(/xxxxx|shu_(agent|user)_/)
})

test('长任务在订阅与原流上同时取消', async ({ page, baseURL }) => {
  test.skip(!process.env.LAB_LIVE, 'LAB_LIVE=1 启用真实推理')
  const { space, id } = await owner(page)
  const path = baseURL + '/api/spaces/' + space + '/agents/' + id + '/playground'
  const cookie = (await page.context().cookies()).map((c) => c.name + '=' + c.value).join('; ')
  const call = (method: string, params: unknown) =>
    fetch(path, {
      method: 'POST',
      headers: { ...web, cookie, Origin: baseURL!, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
  const stream = parseSseStream(
    await call('SendStreamingMessage', {
      message: {
        messageId: randomUUID(),
        role: 'ROLE_USER',
        parts: [{ text: '检索并比较大学编程教育与大模型的实证研究' }],
      },
    }),
  )
  const live = JSON.parse((await stream.next()).value!.data).result.task
  const subscribe = parseSseStream(await call('SubscribeToTask', { id: live.id }))
  expect(JSON.parse((await subscribe.next()).value!.data).result.task.id).toBe(live.id)
  expect((await (await call('CancelTask', { id: live.id })).json()).result.status.state).toBe(
    'TASK_STATE_CANCELED',
  )
  for (const events of [stream, subscribe]) {
    const states = []
    for await (const event of events)
      states.push(JSON.parse(event.data).result.statusUpdate?.status.state)
    expect(states).toContain('TASK_STATE_CANCELED')
  }
})
