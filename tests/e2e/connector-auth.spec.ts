import { randomBytes } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { gatewaySpace } from './gateway-fixture.js'

// 用原生请求只核对握手状态码，避免在失败输出中记录票据。
function upgrade(base: string, id: string, ticket: string, fromBrowser = false) {
  return new Promise<number | undefined>((resolve, reject) => {
    const req = httpRequest(new URL('/api/connectors/' + id + '/tunnel', base), {
      headers: {
        Upgrade: 'websocket',
        Connection: 'Upgrade',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        Authorization: 'Bearer ' + ticket,
        ...(fromBrowser ? { Origin: base } : {}),
      },
      signal: AbortSignal.timeout(5000),
    })
    req.on('response', (res) => {
      res.resume()
      resolve(res.statusCode)
    })
    req.on('upgrade', (res, socket) => {
      socket.destroy()
      resolve(res.statusCode)
    })
    req.on('error', () => reject(new Error('连接握手失败')))
    req.end()
  })
}

const headers = { 'X-Shunhua': 'web' }
const proof = () => 'shc_' + randomBytes(32).toString('base64url')
const cardUrl = 'http://localhost:8000/.well-known/agent-card.json'
const rpcUrl = 'http://127.0.0.1:8000/rpc'
const endpoint = { url: rpcUrl, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }
const card = {
  name: '本地助手',
  description: '确定性回送',
  version: '1.0.0',
  capabilities: {},
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  skills: [{ id: 'echo', name: '回送', description: '回送文本', tags: ['文本'] }],
  supportedInterfaces: [endpoint],
}

test('Connector 绑定要求登录与空间归属，同机重连复用身份，其他设备或空间独立授权', async ({
  request,
  playwright,
  baseURL,
}) => {
  test.skip(!!process.env.WEB_URL, '仅使用隔离测试空间')
  test.setTimeout(60000)
  const owner = await gatewaySpace(request, '共享测试')
  const member = await playwright.request.newContext({ baseURL })
  let second: Awaited<ReturnType<typeof gatewaySpace>> | undefined
  try {
    const path = owner.base + '/connectors'
    const data = { proof: proof(), cardUrl, rpcUrl, card }
    const attempt = (client: APIRequestContext, url = path, payload: object = data) =>
      client.post(url, { headers, data: payload }).then((response) => response.status())
    expect(await attempt(member)).toBe(401)
    const personal = { ...headers, Authorization: 'Bearer ' + (await owner.issue()) }
    expect((await member.post(path, { headers: personal, data })).status()).toBe(401)

    second = await gatewaySpace(member, '另一空间')
    expect(await attempt(member)).toBe(403)
    const { user } = await (await member.get('/api/me')).json()
    const invite = await owner.post(owner.base + '/invitations', { email: user.email })
    await second.post(owner.base + '/invitations/' + invite.id + '/accept')

    // 本地地址与卡片由客户端提交，服务端须单独校验两者的对应关系。
    const at = (url: string) => ({ ...card, supportedInterfaces: [{ ...endpoint, url }] })
    const otherPort = 'http://127.0.0.1:8001/rpc'
    const external = 'http://example.test:8000/rpc'
    for (const invalid of [
      {
        cardUrl: cardUrl.replace('localhost', 'example.test'),
        rpcUrl: external,
        card: at(external),
      },
      { rpcUrl: otherPort, card: at(otherPort) },
      { rpcUrl: rpcUrl + '/other' },
      { card: { ...card, supportedInterfaces: [{ ...endpoint, protocolBinding: 'GRPC' }] } },
      { card: { ...card, description: data.proof } },
      {
        card: {
          ...card,
          securityRequirements: [{ schemes: { bearer: { list: [] } } }],
          securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: 'bearer' } } },
        },
      },
    ]) {
      expect(await attempt(member, path, { ...data, ...invalid })).toBe(400)
    }

    const bind = async (url: string, token: string) => {
      const response = await member.post(url, { headers, data: { ...data, proof: token } })
      expect(response.status()).toBe(201)
      const result = await response.json()
      expect(Object.keys(result)).toEqual(['id'])
      expect(typeof result.id === 'string' && /^[0-9a-f-]{36}$/.test(result.id)).toBe(true)
      return result.id as string
    }
    const [id, again] = await Promise.all([bind(path, data.proof), bind(path, data.proof)])
    expect(again).toBe(id)
    // 空间所有者也不能接管他人的本地绑定。相同负责人切换空间须使用独立凭证。
    expect(await attempt(request)).toBe(403)
    const other = second.base + '/connectors'
    expect(await attempt(member, other)).toBe(403)
    const different = await bind(other, proof())
    expect(different).not.toBe(id)
    expect(await bind(path, proof())).not.toBe(id)

    const tickets = path + '/' + id + '/tickets'
    expect(await attempt(request, tickets)).toBe(403)
    expect(await attempt(member, tickets, { ...data, proof: proof() })).toBe(403)
    expect(await attempt(member, other + '/' + id + '/tickets')).toBe(403)
    const issue = async () => {
      const response = await member.post(tickets, { headers, data })
      expect(response.status()).toBe(201)
      return (await response.json()).ticket as string
    }
    const superseded = await issue()
    const valid = await issue()
    expect(await upgrade(baseURL!, id, superseded)).toBe(401)
    expect(await upgrade(baseURL!, different, valid)).toBe(401)
    expect(await upgrade(baseURL!, id, valid, true)).toBe(401)
    expect(await upgrade(baseURL!, id, valid)).toBe(101)
    expect(await upgrade(baseURL!, id, valid)).toBe(401)

    const registry = owner.base + '/registry'
    const identities = await (await member.get(registry)).json()
    expect(/shc_|connectorHash/i.test(JSON.stringify(identities))).toBe(false)
    expect(identities).toHaveLength(2)
    expect(await (await member.get(owner.base + '/agents')).json()).toEqual([])
    const target = registry + '/' + id
    expect((await member.put(target + '/server', { headers, data: { cardUrl } })).status()).toBe(
      409,
    )
    expect((await member.post(target + '/sync', { headers, data: {} })).status()).toBe(409)
    // 在已有身份上启用代理不能替代负责人授权，也不能重置已轮换、撤销或暂停的密钥。
    const proxy = () => attempt(member, path, { ...data, client: true })
    expect(await proxy()).toBe(409)
    expect((await member.post(target + '/client', { headers })).ok()).toBe(true)
    expect(await attempt(request, path, { ...data, client: true })).toBe(403)
    expect(await attempt(member, tickets, { ...data, client: true })).toBe(400)
    expect(await proxy()).toBe(201)
    const reveal = async () => {
      const r = await member.post(target + '/key/reveal', { headers })
      expect(r.ok()).toBe(true)
      return (await r.json()).key as string
    }
    const initial = await reveal()
    expect(await proxy()).toBe(201)
    expect((await reveal()) === initial).toBe(true)
    expect((await member.delete(target + '/client', { headers })).ok()).toBe(true)
    expect(await proxy()).toBe(409)
    expect(await bind(path, data.proof)).toBe(id)
    expect((await member.post(target + '/client', { headers })).ok()).toBe(true)
    expect((await member.delete(target + '/key', { headers })).ok()).toBe(true)
    expect(await proxy()).toBe(409)
    expect((await member.post(target + '/key/reveal', { headers })).status()).toBe(404)
    const disabled = await request.patch(target, { headers, data: { disabled: true } })
    expect(disabled.ok()).toBe(true)
    expect(await attempt(member)).toBe(403)
  } finally {
    await Promise.all([owner.dispose(), second?.dispose()]).finally(() => member.dispose())
  }
})
