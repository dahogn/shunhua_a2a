import { randomUUID } from 'node:crypto'
import { CancelTaskRequest, parseSseStream, SendMessageRequest } from '@a2a-js/sdk'
import { TaskNotFoundError } from '@a2a-js/sdk/errors'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'
import { signupWithRetry } from './signup.js'

const headers = { 'X-Shunhua': 'web' }
const deny = { caller: '*', discover: false, invoke: false, observe: false, readBody: false }

async function canvas(viewer: APIRequestContext, url: string) {
  const { cookies } = await viewer.storageState()
  const cookie = cookies.map((c) => c.name + '=' + c.value).join('; ')
  const response = await fetch(url, {
    headers: { cookie },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  expect(response.status).toBe(200)
  return parseSseStream(response)
}

test('服务级授权逐次生效，缓存卡片、观测与管理权限均不能代替任务归属', async ({
  request,
  baseURL,
  playwright,
}) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(60000)
  const { space, base, post, issue, dispose } = await gatewaySpace(request, '分级授权')
  const viewer = await playwright.request.newContext({ baseURL })
  const { rpc, token, server, received } = await protocolAgent(5217)
  try {
    const email = randomUUID() + '@example.test'
    const signup = await signupWithRetry(() =>
      viewer.post('/api/auth/sign-up/email', {
        headers,
        data: { email, name: '只读成员', password: randomUUID() },
      }),
    )
    expect(signup.ok()).toBe(true)
    const invite = await post(base + '/invitations', { email })
    const join = await viewer.post(base + '/invitations/' + invite.id + '/accept', { headers })
    expect(join.ok()).toBe(true)
    const viewerId = (await join.json()).userId
    const ownerId = (await (await request.get('/api/me')).json()).user.id
    const registry = base + '/registry'
    const { id: b } = await post(registry, {
      cardUrl: new URL('/.well-known/agent-card.json', rpc).href,
      upstream: { mode: 'bearer', token, url: rpc },
    })
    const { id: a } = await post(registry, { name: '调用方 A' })
    const { id: c } = await post(registry, { name: '仅发现 C' })
    const access = registry + '/' + b + '/access'
    const owner = {
      caller: 'user:' + ownerId,
      discover: true,
      invoke: true,
      observe: true,
      readBody: true,
    }
    const settings = await (await request.get(access)).json()
    const data = {
      revision: settings.revision,
      rules: [
        deny,
        owner,
        { ...deny, caller: 'agent:' + a, discover: true, invoke: true },
        { ...deny, caller: 'agent:' + c, discover: true },
        { ...deny, caller: 'user:' + viewerId, discover: true, observe: true },
      ],
    }
    expect((await viewer.get(access)).status()).toBe(403)
    expect((await viewer.put(access, { headers, data })).status()).toBe(403)
    const saved = await request.put(access, { headers, data })
    expect(saved.ok()).toBe(true)
    expect((await request.put(access, { headers, data })).status()).toBe(409)

    const from = new Date(Date.now() - 60000).toISOString()
    const liveUrl = baseURL + base + '/canvas?from=' + from
    const live = await canvas(viewer, liveUrl)
    expect(JSON.parse((await live.next()).value!.data)).toMatchObject({ snapshot: true, calls: [] })
    const catalog = '/spaces/' + space + '/agents'
    const endpoint = baseURL + catalog + '/' + b + '/'
    const key = (id: string) => issue(registry + '/' + id + '/key')
    const keyA = await key(a)
    const keyC = await key(c)
    const statuses: number[] = []
    const check = async (response: Response) => {
      statuses.push(response.status)
    }
    const client = await sdkClient(endpoint, keyA, false, check)
    const discover = await sdkClient(endpoint, keyC, true, check)
    expect((await discover.getAgentCard()).name).toBe('协议对照')
    const auth = (key: string) => ({ headers: { Authorization: 'Bearer ' + key } })
    expect(await (await request.get(catalog, auth(keyC))).json()).toMatchObject([
      { id: b, canInvoke: false },
    ])
    const text = '仅正文可见-' + randomUUID()
    const input = SendMessageRequest.fromJSON({
      message: { messageId: 'stream', role: 'ROLE_USER', parts: [{ text }] },
    })
    let id = '',
      contextId = ''
    for await (const event of client.sendMessageStream(input)) {
      if (event.payload?.$case === 'task') ({ id, contextId } = event.payload.value)
    }
    expect(id).toBeTruthy()
    expect(contextId).toBeTruthy()

    const metadata = (data: string) => {
      for (const secret of [text, id, contextId]) expect(data).not.toContain(secret)
      return JSON.parse(data)
    }
    const read = async (path: string) => metadata(await (await viewer.get(path)).text())
    const records = base + '/invocations'
    const { items, total } = await read(records)
    expect(total).toBe(1)
    const record = { id: items[0].id, caller: 'agent:' + a, targetId: b, status: 'OK' }
    expect(items).toMatchObject([record])
    const detail = records + '/' + record.id
    expect(await (await request.get(detail)).text()).toContain(text)
    expect(await read(detail)).toMatchObject({
      ...record,
      bodyState: 'restricted',
      events: [],
    })
    const related = records + '?relatedTo=' + record.id
    const trace = records + '?traceId=' + items[0].traceId
    const visible = await read(related)
    expect(visible).toMatchObject({ total: 1, items: [record] })
    expect(visible.items[0]).not.toHaveProperty('sameTask')
    expect(await read(trace)).toEqual(visible)
    const summary = base + '/summary?from=' + from
    expect(await read(summary)).toMatchObject({ calls: 1, recent: [record] })
    const until = '&to=' + new Date(Date.now() + 1000).toISOString()
    const activity = base + '/canvas/activity?from=' + from + until
    expect(await read(activity)).toHaveLength(1)
    const safeFrame = async (events: typeof live) => metadata((await events.next()).value!.data)
    // 实时推送可能合并多帧，也可能先收到 RUNNING。
    let update
    do {
      update = await safeFrame(live)
    } while (update.calls[0]?.status === 'RUNNING')
    expect(update).toMatchObject({ snapshot: false, calls: [record] })
    const replay = await canvas(viewer, liveUrl + until)
    expect(await safeFrame(replay)).toMatchObject({ snapshot: true, calls: [record] })
    await replay.return()

    await expect(discover.sendMessage(input)).rejects.toThrow()
    expect(statuses).toEqual([200, 403])
    const cancel = await viewer.post(base + '/agents/' + b + '/playground', {
      headers: { ...headers, 'A2A-Version': '1.0' },
      data: { jsonrpc: '2.0', id: 1, method: 'CancelTask', params: { id } },
    })
    expect(cancel.status()).toBe(403)
    const deniedCalls = (await (await request.get(records + '?status=ERROR')).json()).items
    expect(deniedCalls).toHaveLength(2)
    expect(deniedCalls).toMatchObject([
      { caller: 'user:' + viewerId, method: 'CancelTask', failure: 'FORBIDDEN' },
      { caller: 'agent:' + c, method: 'SendMessage', failure: 'FORBIDDEN' },
    ])
    for (const entry of deniedCalls) {
      const denied = await request.get(records + '/' + entry.id)
      expect(metadata(await denied.text())).toMatchObject({
        events: [],
        forwardedAt: null,
        rpcCode: null,
        status: 'ERROR',
        targetId: b,
      })
    }
    const admin = await sdkClient(endpoint, await issue())
    await expect(admin.cancelTask(CancelTaskRequest.fromJSON({ id }))).rejects.toBeInstanceOf(
      TaskNotFoundError,
    )

    const revoked = await request.put(access, {
      headers,
      data: { revision: (await saved.json()).revision, rules: [deny, owner] },
    })
    expect(revoked.ok()).toBe(true)
    // 原客户端保留已经解析的卡片。新请求仍须通过同一策略检查。
    await expect(client.sendMessage(input)).rejects.toThrow()
    expect(statuses).toEqual([200, 403, 403])
    expect(received.map((r) => r.method)).toEqual(['SendStreamingMessage'])
    expect(await (await request.get(catalog, auth(keyA))).json()).toEqual([])
    expect((await request.get(endpoint + '.well-known/agent-card.json', auth(keyA))).status()).toBe(
      404,
    )
    const service = base + '/agents/' + b
    expect(await read(base + '/agents')).toEqual([])
    expect((await viewer.get(service)).status()).toBe(404)
    expect((await viewer.post(service + '/check', { headers })).status()).toBe(404)
    expect(await read(records)).toEqual({ total: 0, items: [] })
    expect(await read(trace)).toEqual({ total: 0, items: [] })
    expect((await viewer.get(related)).status()).toBe(404)
    expect((await viewer.get(detail)).status()).toBe(404)
    expect(await read(summary)).toMatchObject({
      calls: 0,
      recent: [],
      published: 0,
      services: [],
    })
    expect(await read(activity)).toEqual([])
    const hidden = await canvas(viewer, liveUrl + until)
    expect(await safeFrame(hidden)).toMatchObject({ snapshot: true, calls: [] })
    await hidden.return()
    let last
    for await (const event of live) last = event.type
    expect(last).toBe('revoked')
    const disabled = await request.patch(registry + '/' + b, { headers, data: { disabled: true } })
    expect(disabled.ok()).toBe(true)
    await expect(admin.sendMessage(input)).rejects.toThrow()
    const inactive = (await (await request.get(records)).json()).items[0]
    expect(inactive).toMatchObject({ failure: 'TARGET_UNAVAILABLE', forwardedAt: null })
    expect(received.map((r) => r.method)).toEqual(['SendStreamingMessage'])
    // 删除服务也不能让历史通信回落到默认共享。
    expect((await request.delete(registry + '/' + b, { headers })).ok()).toBe(true)
    expect((await viewer.get(detail)).status()).toBe(404)
    expect((await request.get(detail)).status()).toBe(200)
  } finally {
    server.close()
    await viewer.dispose()
    await dispose()
  }
})
