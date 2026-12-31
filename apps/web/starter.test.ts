import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const file = fileURLToPath(new URL('./public/starter/agent.mjs', import.meta.url))
const base = 'http://127.0.0.1:4403'
const path = '/spaces/team/agents/peer/'
const gateway = 'http://127.0.0.1:4404'
const key = 'shu_agent_' + randomBytes(32).toString('base64url')
const inbound = randomBytes(32).toString('base64url')
const credentials = { SHU_PORT: '4403', SHU_ENDPOINT: gateway + path, SHU_KEY: key }

it('匿名入门模式可以整理待办，无法委托下游', async () => {
  const agent = spawn(process.execPath, [file], { env: { SHU_PORT: '4403' }, windowsHide: true })
  try {
    await once(agent.stdout, 'data', { signal: AbortSignal.timeout(3000) })
    const card = await (await fetch(base + '/.well-known/agent-card.json')).json()
    expect(card.securityRequirements).toBeUndefined()
    async function send(text: string) {
      const message = { role: 'ROLE_USER', messageId: randomUUID(), parts: [{ text }] }
      const response = await fetch(base + '/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'A2A-Version': '1.0' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message } }),
      })
      return (await response.json()).result.message.parts[0].text
    }
    expect(await send('核对订单')).toBe('待办清单（1 项）\n1. 核对订单')
    expect(await send('委托：核对订单')).toContain('未配置下游')
  } finally {
    if (agent.kill()) await once(agent, 'exit')
  }
})

it('助手不能借用个人密钥发起委托', () => {
  const personal = 'shu_user_' + randomBytes(32).toString('base64url')
  const result = spawnSync(process.execPath, [file], {
    env: { ...credentials, SHU_INBOUND_TOKEN: inbound, SHU_KEY: personal },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 3000,
  })
  expect(result.status).toBe(1)
  expect(result.stderr.includes('Client 密钥')).toBe(true)
  expect([inbound, personal].some((s) => (result.stdout + result.stderr).includes(s))).toBe(false)
})

it('缺失、弱或复用出站密钥的入站令牌阻止启动', () => {
  for (const token of [undefined, 'weak', 'a'.repeat(64), key]) {
    const result = spawnSync(process.execPath, [file], {
      env: { ...credentials, SHU_INBOUND_TOKEN: token },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 2000,
    })
    const output = result.stdout + result.stderr
    expect(output.includes(key) || (token && output.includes(token))).toBeFalsy()
    expect(result.status).toBe(1)
    expect(output.includes('SHU_INBOUND_TOKEN')).toBe(true)
  }
})

it('单文件模板只向预设网关委托一次，并隔离凭证、关联标记和重定向', async () => {
  const link = 'shl_' + randomBytes(48).toString('base64')
  const traceparent =
    '00-' + randomBytes(16).toString('hex') + '-' + randomBytes(8).toString('hex') + '-01'
  const leaked = (text: string) =>
    [key, inbound, link, traceparent].some((value) => text.includes(value))
  const calls: string[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const { id, params } = JSON.parse(body)
    const text = params.message.parts[0].text
    calls.push(text)
    if (
      req.url !== path ||
      req.headers.authorization !== 'Bearer ' + key ||
      req.headers['x-shunhua-parent-link'] !== link ||
      req.headers.traceparent !== traceparent ||
      req.headers['a2a-version'] !== '1.0' ||
      !params.message.metadata.starterDelegated ||
      leaked(body) ||
      JSON.stringify(req.headers).includes(inbound)
    ) {
      res.writeHead(403).end()
      return
    }
    if (text === '跳转') {
      res.writeHead(307, { Location: gateway + '/other' }).end()
      return
    }
    const reply = text === '回显' ? key + link : text === '令牌' ? inbound : '下游已收到'
    const message = { role: 'ROLE_AGENT', messageId: randomUUID(), parts: [{ text: reply }] }
    const task = {
      id: randomUUID(),
      contextId: randomUUID(),
      status: { state: 'TASK_STATE_COMPLETED', message },
    }
    const result = text === '状态消息' ? { task } : { message }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
  server.listen(4404, '127.0.0.1')
  await once(server, 'listening')

  const agent = spawn(process.execPath, [file], {
    env: {
      ...credentials,
      SHU_NAME: '订单助手',
      SHU_ORIGIN: 'https://orders.example.org',
      SHU_INBOUND_TOKEN: inbound,
    },
    windowsHide: true,
  })
  let logs = ''
  agent.stdout.on('data', (chunk) => (logs += chunk))
  agent.stderr.on('data', (chunk) => (logs += chunk))
  async function send(text: string, starterDelegated = false, token: string | null = inbound) {
    const message = {
      role: 'ROLE_USER',
      messageId: randomUUID(),
      parts: [{ text }],
      metadata: { starterDelegated, endpoint: gateway + '/other' },
    }
    const response = await fetch(base + '/rpc', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'A2A-Version': '1.0',
        'X-Shunhua-Invocation-Link': link,
        traceparent,
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message } }),
    })
    const body = await response.text()
    expect(leaked(body)).toBe(false)
    if (response.status === 401) {
      expect(response.headers.get('www-authenticate')).toBe('Bearer')
    }
    if (response.status !== 200) return response.status
    return JSON.parse(body).result.message.parts[0].text
  }
  try {
    await once(agent.stdout, 'data', { signal: AbortSignal.timeout(3000) })
    const card = await (await fetch(base + '/.well-known/agent-card.json')).json()
    expect(card.name).toBe('订单助手')
    expect(card.supportedInterfaces[0].url).toBe('https://orders.example.org/rpc')
    expect(leaked(JSON.stringify(card))).toBe(false)
    expect(card.securitySchemes.Bearer.httpAuthSecurityScheme.scheme).toBe('bearer')
    expect(card.securityRequirements[0].schemes).toHaveProperty('Bearer')
    expect(JSON.stringify(card)).not.toContain(gateway)
    expect((await fetch(base + '/rpc', { method: 'OPTIONS' })).status).toBe(204)
    expect(await send('核对订单', false, null)).toBe(401)
    expect(await send('委托：核对订单', false, null)).toBe(401)
    expect(await send('委托：核对订单', false, key)).toBe(401)
    expect(await send('委托：核对订单', false, randomBytes(32).toString('base64url'))).toBe(401)
    expect(await send('委托：' + inbound)).toBe(400)
    expect(await send('委托：' + key)).toBe(400)
    expect(calls).toHaveLength(0)
    expect(await send(card.skills[0].examples[0])).toBe(
      '待办清单（2 项）\n1. 核对订单\n2. 联系仓库',
    )
    expect(await send('委托：核对订单')).toBe('下游已收到')
    expect(await send('委托：状态消息')).toBe('下游已收到')
    expect(await send('委托：再次委托', true)).toContain('最多委托一次')
    expect(await send('委托：委托：再次委托')).toContain('最多委托一次')
    expect(await send('委托：回显')).toContain('未取得下游文本结果')
    expect(await send('委托：令牌')).toContain('未取得下游文本结果')
    expect(await send('委托：跳转')).toContain('未取得下游文本结果')
    expect(calls).toEqual(['核对订单', '状态消息', '回显', '令牌', '跳转'])
    expect(leaked(logs)).toBe(false)
  } finally {
    agent.kill()
    server.close()
  }
})
