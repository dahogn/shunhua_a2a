import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { SendMessageRequest } from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import type { AgentSummary, InvocationPage } from '../../packages/contracts/src/index.js'
import { gatewaySpace, sdkClient } from '../e2e/gateway-fixture.js'
import { signupWithRetry } from '../e2e/signup.js'
import { terminal } from './process.js'

const headers = { 'X-Shunhua': 'web' }
const example = '核对订单；联系仓库；核对订单'
const englishResult = 'Checklist (2 items)\n1. 核对订单\n2. 联系仓库'
const cardPath = '.well-known/agent-card.json'

test('两位开发者用 Connector 和直接接入发布模板，按技能发现、试用并跨服务委托', async ({
  playwright,
  request,
  baseURL,
}) => {
  test.setTimeout(155000)
  const team = await gatewaySpace(request, '订单协作组')
  const { base, space } = team
  const peer = await playwright.request.newContext({ baseURL })
  const email = randomUUID() + '@example.test'
  const password = randomUUID()
  const { cli, connect } = terminal(randomUUID(), password, undefined, 'en')
  let link: ReturnType<typeof connect> | undefined
  let signedIn = false
  const stop: (() => Promise<void>)[] = []
  async function start(port: number, env: Record<string, string> = {}) {
    const service = spawn(process.execPath, ['apps/web/public/starter/agent.mjs'], {
      windowsHide: true,
      env: { SHU_PORT: String(port), ...env },
    })
    const closed = once(service, 'close')
    stop.push(async () => {
      service.kill()
      await closed
    })
    await once(service.stdout, 'data', { signal: AbortSignal.timeout(10000) })
    const origin = 'http://127.0.0.1:' + port
    expect((await fetch(origin + '/' + cardPath, { redirect: 'error' })).ok).toBe(true)
    return origin
  }

  const catalog = baseURL + '/spaces/' + space + '/agents'
  async function discover(skill: string, id: string, key: string) {
    const response = await fetch(catalog + '?q=' + encodeURIComponent(skill), {
      headers: { Authorization: 'Bearer ' + key },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    expect(response.ok).toBe(true)
    const entries: AgentSummary[] = await response.json()
    expect(entries.map((a) => a.id)).toEqual([id])
    const url = catalog + '/' + id + '/'
    expect(entries[0].skills).toContain(skill)
    expect(entries[0].canInvoke).toBe(true)
    expect(entries[0].gatewayCardUrl).toBe(url + cardPath)
    const client = await sdkClient(url, key)
    return async (text: string, expected = '待办清单（2 项）\n1. 核对订单\n2. 联系仓库') => {
      const result = await client.sendMessage(
        SendMessageRequest.fromJSON({
          message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text }] },
        }),
        { signal: AbortSignal.timeout(15000) },
      )
      const received = performance.now()
      expect(result).toMatchObject({
        parts: [{ content: { value: expected } }],
      })
      return received
    }
  }
  try {
    const signed = await signupWithRetry(() =>
      peer.post('/api/auth/sign-up/email', {
        headers,
        data: { email, password, name: '清单开发者' },
      }),
    )
    expect(signed.ok()).toBe(true)
    const colleague = (await signed.json()).user.id
    const owner = (await (await request.get('/api/me')).json()).user.id
    const invite = await team.post(base + '/invitations', { email })
    expect(
      (await peer.post(base + '/invitations/' + invite.id + '/accept', { headers })).ok(),
    ).toBe(true)
    const personal = await team.issue()
    expect((await peer.post(base + '/me/key', { headers })).ok()).toBe(true)
    const peerKey = (await (await peer.post(base + '/me/key/reveal', { headers })).json()).key
    await cli(
      ['login', '--server', baseURL!, '--email', email, '--password-stdin', '--space', space],
      password + '\n',
    )
    signedIn = true

    // 两端均从服务、身份与凭证就绪后开始计时，包含上线检查、目录搜索、读卡及同事首次收件。
    const local = await start(5250, { SHU_LANG: 'en' })
    const connecting = performance.now()
    link = connect(local)
    const target = await link.online()
    const checklist = await discover('Organize tasks', target, personal)
    const connectorMs = Math.round((await checklist(example, englishResult)) - connecting)

    const name = '订单协作助手'
    const { id } = await team.post(base + '/registry', { name })
    const registry = base + '/registry/' + id
    const token = randomBytes(32).toString('hex')
    const clientKey = await team.issue(registry + '/key')
    const remote = await start(5213, {
      SHU_NAME: name,
      SHU_ENDPOINT: catalog + '/' + target + '/',
      SHU_KEY: clientKey,
      SHU_INBOUND_TOKEN: token,
    })
    const publishing = performance.now()
    const published = await request.put(registry + '/server', {
      headers,
      data: {
        cardUrl: remote + '/' + cardPath,
        upstream: { mode: 'bearer', url: remote + '/rpc', token },
      },
    })
    expect(published.ok()).toBe(true)
    const orders = await discover('委托下游', id, peerKey)
    const directMs = Math.round((await orders(example)) - publishing)
    // 委托给英文服务时保留返回的标题和用户填写的中文事项。
    await orders('Delegate: ' + example, englishResult)

    const { items }: InvocationPage = await (
      await request.get(base + '/invocations?order=asc')
    ).json()
    expect(items).toHaveLength(4)
    const [localCall, directCall, parent, child] = items
    expect(localCall).toMatchObject({ caller: 'user:' + owner, targetId: target, status: 'OK' })
    const userCall = { caller: 'user:' + colleague, targetId: id, status: 'OK' }
    expect(directCall).toMatchObject(userCall)
    expect(parent).toMatchObject({ ...userCall, parentInvocationId: null })
    expect(parent.traceId).toMatch(/^[a-f0-9]{32}$/)
    expect(parent.spanId).toMatch(/^[a-f0-9]{16}$/)
    expect(child).toMatchObject({
      caller: 'agent:' + id,
      targetId: target,
      status: 'OK',
      parentInvocationId: parent.id,
      traceId: parent.traceId,
      parentSpanId: parent.spanId,
    })
    expect(child.spanId).not.toBe(parent.spanId)
    expect(new Set(items.map((row) => row.traceId)).size).toBe(3)
    console.log('从发布到同事首次收到回复（毫秒）', { connectorMs, directMs })
    await writeFile(
      test.info().outputPath('timing.json'),
      JSON.stringify({ connectorMs, directMs }),
      'utf8',
    )
  } finally {
    try {
      await link?.stop()
    } finally {
      await Promise.all([
        ...stop.map((close) => close()),
        signedIn && cli(['logout', '--forget-device']),
        peer.dispose(),
        team.dispose(),
      ])
    }
  }
})
