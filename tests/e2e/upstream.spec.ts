import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'
import { register } from './signup.js'
import { authCard as cardUrl, authRpc } from './card-source.js'

test('同一服务注册在两个空间，进行中的调用阻止删除，删除后只撤销目标空间', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  const headers = { 'X-Shunhua': 'web' }
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST')
      return res.end(
        JSON.stringify({
          name: '共享服务',
          description: '空间隔离',
          version: '1',
          supportedInterfaces: [
            { protocolBinding: 'JSONRPC', protocolVersion: '1.0', url: authRpc },
          ],
          capabilities: {},
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [],
        }),
      )
    let body = ''
    for await (const chunk of req) body += chunk
    entered.resolve()
    await release.promise
    res.end(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(body).id, result: { tasks: [] } }))
  }).listen(Number(new URL(cardUrl).port), '127.0.0.1')
  await once(server, 'listening')
  const post = (path: string, data = {}) => page.request.post(path, { headers, data })
  const setup = async () => {
    const { id } = await (await post('/api/spaces', { name: '同名空间' })).json()
    const path = '/api/spaces/' + id
    const agent = await (await post(path + '/registry', { cardUrl })).json()
    expect(agent.id).toBeTruthy()
    await post(path + '/me/key')
    const { key } = await (await post(path + '/me/key/reveal')).json()
    const call = () =>
      page.request.post('/spaces/' + id + '/agents/' + agent.id + '/', {
        headers: { Authorization: 'Bearer ' + key, 'A2A-Version': '1.0' },
        data: { jsonrpc: '2.0', id: 1, method: 'ListTasks', params: {} },
      })
    return { path, call }
  }
  try {
    await register(page, {
      name: '所有者',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const a = await setup()
    const b = await setup()
    const data = { name: '清理项目' }
    expect((await page.request.patch(a.path, { headers, data })).ok()).toBe(true)
    const pending = a.call()
    await entered.promise
    const remove = () => page.request.delete(a.path, { headers, data })
    expect((await remove()).status()).toBe(409)
    release.resolve()
    expect(await (await pending).json()).toMatchObject({ result: { tasks: [] } })
    const preview = await page.request.get(a.path + '/deletion-preview')
    expect(await preview.json()).toMatchObject({ ...data, members: 1, agents: 1, invocations: 1 })
    expect((await remove()).ok()).toBe(true)
    expect((await a.call()).status()).toBe(401)
    expect(await (await b.call()).json()).toMatchObject({ result: { tasks: [] } })
    expect((await page.request.delete(b.path, { headers, data: { name: '同名空间' } })).ok()).toBe(
      true,
    )
  } finally {
    release.resolve()
    server.close()
  }
})

test('Server 匿名、令牌轮换、任务与流式调用、地址变更和回显隔离', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  const headers = { 'X-Shunhua': 'web' }
  const good = randomUUID(),
    wrong = randomUUID()
  const task = {
    id: randomUUID(),
    contextId: randomUUID(),
    status: { state: 'TASK_STATE_WORKING' },
  }
  const endpoint = { protocolBinding: 'JSONRPC', protocolVersion: '1.0', url: authRpc }
  const card = {
    name: '受控服务',
    version: '1',
    description: '认证测试',
    supportedInterfaces: [endpoint],
    capabilities: { streaming: true },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [],
    securitySchemes: { auth: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
    securityRequirements: [{ schemes: {} }, { schemes: { auth: {} } }],
  }
  const calls: string[] = []
  let leaked = false
  let echo = false
  const server = createServer(async (req, res) => {
    const auth = req.headers.authorization
    if (req.headers.cookie || req.headers['x-shunhua'] || auth?.includes('shu_')) leaked = true
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') {
      if (auth) leaked = true
      return res.end(JSON.stringify(card))
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const { id, method } = JSON.parse(body)
    const mode = !auth ? 'anonymous' : auth === 'Bearer ' + good ? 'bearer' : 'rejected'
    calls.push(req.url + ' ' + method + ' ' + mode)
    if (mode === 'rejected') return res.writeHead(401).end(JSON.stringify({ message: auth }))
    if (echo) res.setHeader('A2A-Extensions', good)
    const result = echo
      ? { task: { ...task, metadata: { text: good } } }
      : method === 'ListTasks'
        ? { tasks: [task] }
        : ['GetTask', 'CancelTask'].includes(method)
          ? task
          : { task }
    const json = JSON.stringify({ jsonrpc: '2.0', id, result })
    if (method === 'SubscribeToTask' || method === 'SendStreamingMessage') {
      res.setHeader('Content-Type', 'text/event-stream')
      return res.end('data: ' + json + '\n\n')
    }
    res.end(json)
  }).listen(Number(new URL(cardUrl).port), '127.0.0.1')
  await once(server, 'listening')
  let path = ''
  try {
    await register(page, {
      name: '负责人',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const post = (url: string, data: unknown) => page.request.post(url, { headers, data })
    const { id: space } = await (await post('/api/spaces', { name: '认证测试' })).json()
    const base = '/api/spaces/' + space
    const registry = base + '/registry'
    const { id } = await (await post(registry, { cardUrl })).json()
    path = registry + '/' + id
    await post(base + '/me/key', {})
    const { key } = await (await post(base + '/me/key/reveal', {})).json()
    const rpc = '/spaces/' + space + '/agents/' + id + '/'
    const auth = { Authorization: 'Bearer ' + key, 'A2A-Version': '1.0' }
    const message = {
      message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: '你好' }] },
    }
    const invoke = async (method: string, params: object, playground = false) => {
      const reply = await page.request.post(
        playground ? base + '/agents/' + id + '/playground' : rpc,
        {
          headers: playground ? { ...headers, 'A2A-Version': '1.0' } : auth,
          data: { jsonrpc: '2.0', id: 1, method, params },
        },
      )
      expect(reply.status()).toBe(200)
      expect(reply.headers()['a2a-extensions']).toBeUndefined()
      return reply.text()
    }
    const configure = (token: string, url = authRpc) =>
      post(path + '/sync', { upstream: { mode: 'bearer', token, url } })
    expect(await invoke('SendMessage', message)).toContain(task.id)
    expect(calls).toEqual(['/rpc SendMessage anonymous'])
    expect((await configure(key)).status()).toBe(400)
    expect((await configure(wrong)).ok()).toBe(true)
    const denied = await invoke('SendStreamingMessage', message, true)
    expect(denied).toContain('上游认证失败')
    expect(denied.includes(wrong)).toBe(false)
    expect(calls.slice(1)).toEqual(['/rpc SendStreamingMessage rejected'])
    expect((await configure(good)).ok()).toBe(true)
    expect((await post(path + '/sync', {})).ok()).toBe(true)
    for (const method of [
      'SendMessage',
      'SendStreamingMessage',
      'GetTask',
      'SubscribeToTask',
      'ListTasks',
      'CancelTask',
    ]) {
      const params = method.startsWith('Send')
        ? message
        : method === 'ListTasks'
          ? {}
          : { id: task.id }
      expect(await invoke(method, params, method === 'SendStreamingMessage')).toContain(task.id)
      expect(calls.at(-1)).toBe('/rpc ' + method + ' bearer')
    }
    echo = true
    const reflected = await invoke('SendMessage', message)
    expect(reflected).toContain('"error"')
    echo = false
    const records = base + '/invocations'
    const list = await (await page.request.get(records)).json()
    const responses = [
      reflected,
      JSON.stringify(list),
      await (await page.request.get(registry)).text(),
      await (await page.request.get(base + '/agents')).text(),
      await (await page.request.get(rpc + '.well-known/agent-card.json', { headers: auth })).text(),
    ]
    for (const item of list.items)
      responses.push(await (await page.request.get(records + '/' + item.id)).text())
    for (const secret of [key, good, wrong, 'upstreamCipher'])
      expect(responses.some((text) => text.includes(secret))).toBe(false)

    endpoint.url += '/new'
    expect((await post(path + '/sync', {})).status()).toBe(409)
    expect((await configure(good)).status()).toBe(409)
    expect(await invoke('GetTask', { id: task.id })).toContain(task.id)
    expect(calls.at(-1)).toBe('/rpc GetTask bearer')
    expect((await post(path + '/sync', { upstream: { mode: 'anonymous' } })).ok()).toBe(true)
    await invoke('ListTasks', {})
    expect(calls.at(-1)).toBe('/rpc/new ListTasks anonymous')
    expect((await configure(good, endpoint.url)).ok()).toBe(true)
    await invoke('ListTasks', {})
    expect(calls.at(-1)).toBe('/rpc/new ListTasks bearer')
    expect((await page.request.delete(path + '/server/auth', { headers })).ok()).toBe(true)
    await invoke('ListTasks', {})
    expect(calls.at(-1)).toBe('/rpc/new ListTasks anonymous')
    expect(leaked).toBe(false)
  } finally {
    if (path) await page.request.delete(path, { headers })
    server.close()
  }
})
