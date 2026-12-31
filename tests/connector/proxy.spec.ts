import { GetTaskRequest, SendMessageRequest, TaskState } from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import type { InvocationPage } from '../../packages/contracts/src/index.js'
import { gatewaySpace, sdkClient } from '../e2e/gateway-fixture.js'
import { protocolAgent } from '../e2e/protocol-agent.js'
import { testServer } from '../e2e/test-server.js'
import { proxy, share } from './peer.js'

const headers = { 'X-Shunhua': 'web' }
const input = (messageId: string) =>
  SendMessageRequest.fromJSON({
    message: { messageId, role: 'ROLE_USER', parts: [{ text: '检查' }] },
  })
const auth = (token: string) => ({
  headers: { Authorization: 'Bearer ' + token },
  redirect: 'error' as const,
})

test('独立服务经本机代理主动委托，沿用 Agent 身份、密钥轮换及双向停用规则', async ({
  playwright,
}) => {
  test.setTimeout(155000)
  const { server, rpc, token, received } = await protocolAgent(5239)
  const cardUrl = new URL('/.well-known/agent-card.json', rpc).href
  const { baseURL, request, close } = await testServer(playwright, {
    PORT: '3399',
    GRPC_PORT: '5399',
    TRUSTED_AGENT_CARD_URLS: cardUrl,
    TRUSTED_AGENT_RPC_URLS: rpc,
  })
  const team = await gatewaySpace(request, '数据组')
  const { space, base } = team
  const local = await playwright.request.newContext({ baseURL })
  const catalog = '/spaces/' + space + '/agents'
  let peer: Awaited<ReturnType<typeof share>> | undefined
  try {
    // 同事直接登记受保护的服务。本机开发者只获邀进入这一空间。
    const { id: target } = await team.post(base + '/registry', {
      cardUrl,
      upstream: { mode: 'bearer', url: rpc, token },
    })
    const remotePath = catalog + '/' + target + '/'
    peer = await share(
      local,
      baseURL,
      space,
      target,
      async (email) => (await team.post(base + '/invitations', { email })).id,
    )
    const { id, proxyToken } = peer
    const identity = base + '/registry/' + id
    const keyPath = identity + '/key'
    const reveal = async () => {
      const r = await local.post(keyPath + '/reveal', { headers })
      expect(r.status()).toBe(201)
      return (await r.json()).key as string
    }
    const previous = await reveal()
    expect((await request.post(keyPath + '/reveal', { headers })).status()).toBe(403)
    expect((await fetch(proxy + catalog)).status).toBe(401)
    expect((await fetch(proxy + catalog, auth(previous))).status).toBe(401)
    expect((await fetch(proxy + '/api/me', auth(proxyToken))).status).toBe(403)
    const list = await fetch(proxy + catalog + '?q=' + encodeURIComponent('协议'), auth(proxyToken))
    expect(list.status).toBe(200)
    expect(await list.json()).toMatchObject([
      { id: target, gatewayCardUrl: proxy + remotePath + '.well-known/agent-card.json' },
    ])
    const proxied = await sdkClient(proxy + remotePath, proxyToken)
    expect((await proxied.getAgentCard()).supportedInterfaces).toMatchObject([
      { protocolBinding: 'JSONRPC', url: proxy + remotePath },
    ])
    // 直接使用官方 SDK + 个人 Token 的调用方从网关读卡并发起委托。
    const key = await team.issue()
    const direct = await sdkClient(baseURL + catalog + '/' + id + '/', key)
    const answer = await direct.sendMessage(input('delegate'))
    expect(answer).toMatchObject({ parts: [{ content: { value: '已核对 舜华' } }] })
    const { items }: InvocationPage = await (await request.get(base + '/invocations')).json()
    expect(items).toHaveLength(2)
    const [child, parent] = items
    expect(parent).toMatchObject({ targetId: id, callerName: '数据组', status: 'OK' })
    expect(child).toMatchObject({
      caller: 'agent:' + id,
      targetId: target,
      status: 'OK',
      taskState: 'TASK_STATE_COMPLETED',
      parentInvocationId: parent.id,
      traceId: parent.traceId,
      parentSpanId: parent.spanId,
    })
    const { events } = await (await request.get(base + '/invocations/' + child.id)).json()
    expect(events).toHaveLength(5)
    const taskId = events[1].payload.result.task.id as string
    expect(taskId).toBeTruthy()
    expect(/sh[cpt]_|shl_|shu_(agent|user)_/.test(JSON.stringify(events))).toBe(false)
    expect(received).toHaveLength(1)

    // 用同一 SDK 实例查询原任务。轮换后不用刷新代理或替换本机凭证。
    expect((await local.post(keyPath, { headers })).ok()).toBe(true)
    expect((await fetch(baseURL + catalog, auth(previous))).status).toBe(401)
    const current = await reveal()
    expect(current === previous).toBe(false)
    const lookup = () => proxied.getTask(GetTaskRequest.fromJSON({ id: taskId }))
    await expect(lookup()).resolves.toMatchObject({
      status: { state: TaskState.TASK_STATE_COMPLETED },
    })
    const plain = await sdkClient(baseURL + remotePath, key)
    await expect(plain.getTask(GetTaskRequest.fromJSON({ id: taskId }))).rejects.toThrow()
    expect(received).toHaveLength(2)
    const related = base + '/invocations?order=asc&relatedTo=' + child.id
    expect(await (await request.get(related)).json()).toMatchObject({
      total: 3,
      items: [
        { id: parent.id, sameTask: false },
        { id: child.id, sameTask: true, parentInvocationId: parent.id },
        { method: 'GetTask', sameTask: true, caller: 'agent:' + id },
      ],
    })
    // 同一 Trace 内撤回入口服务的观测权限，连同父调用标识和计数一起隐藏。
    const access = identity + '/access'
    const { rules, revision } = await (await request.get(access)).json()
    const restricted = await request.put(access, {
      headers,
      data: { revision, rules: [{ ...rules[0], observe: false, readBody: false }] },
    })
    expect(restricted.ok()).toBe(true)
    const visible = await request.get(related)
    expect(await visible.text()).not.toContain(parent.id)
    expect(await visible.json()).toMatchObject({
      total: 2,
      items: [{ id: child.id, parentInvocationId: null }, { method: 'GetTask' }],
    })
    const pause = async () => local.delete(identity + '/client', { headers })
    expect((await pause()).ok()).toBe(true)
    await expect(proxied.sendMessage(input('paused'))).rejects.toThrow()
    await expect(direct.sendMessage(input('inbound'))).resolves.toMatchObject({
      messageId: 'reply',
    })
    expect(received).toHaveLength(2)
    expect((await local.post(identity + '/client', { headers })).ok()).toBe(true)
    await expect(proxied.sendMessage(input('resumed'))).resolves.toMatchObject({
      messageId: 'reply',
    })
    expect((await local.delete(keyPath, { headers })).ok()).toBe(true)
    await expect(lookup()).rejects.toThrow()
    expect((await fetch(baseURL + catalog, auth(current))).status).toBe(401)
    expect((await local.post(keyPath, { headers })).ok()).toBe(true)
    await expect(lookup()).resolves.toMatchObject({ id: taskId })
    const disable = await request.patch(identity, { headers, data: { disabled: true } })
    expect(disable.ok()).toBe(true)
    await expect(proxied.sendMessage(input('disabled'))).rejects.toThrow()
    await expect(direct.sendMessage(input('disabled'))).rejects.toThrow()
    expect(received.map((r) => r.method)).toEqual([
      'SendStreamingMessage',
      'GetTask',
      'SendMessage',
      'GetTask',
    ])
  } finally {
    server.close()
    server.closeAllConnections()
    try {
      await peer?.stop()
    } finally {
      try {
        await team.dispose()
      } finally {
        await local.dispose()
        await close()
      }
    }
  }
})
