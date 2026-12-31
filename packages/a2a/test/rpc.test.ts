import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, test, vi } from 'vitest'
import { parseCard, previewCard, type Card } from '../src/card.js'
import { connect, grpcAddress } from '../src/download.js'
import { restRequest, readRest, restError } from '../src/transport.js'
import {
  decodeReply,
  inspectResult,
  negotiateExtensions,
  parseRequest,
  proxyCard,
} from '../src/rpc.js'

const endpoint = {
  protocolBinding: 'JSONRPC',
  protocolVersion: '1.0',
  url: 'https://example.org/rpc',
  tenant: 'tenant-a',
}
const card = {
  name: 'Agent',
  description: 'test',
  version: '1',
  capabilities: { streaming: true, pushNotifications: true, extendedAgentCard: true },
  supportedInterfaces: [{ ...endpoint, protocolBinding: 'GRPC' }, endpoint],
  securitySchemes: { Private: { httpAuthSecurityScheme: { scheme: 'basic' } } },
  signatures: [{ signature: 'external' }],
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  skills: [
    {
      id: 'a',
      name: 'a',
      description: 'a',
      tags: [],
      securityRequirements: [{ schemes: { Private: {} } }],
    },
  ],
} satisfies Card & { signatures: unknown[] }

test('网关声明空间接口和 Bearer，保留上游原卡片', () => {
  const url = 'https://gateway.test/spaces/a/agents/b/'
  const proxy = proxyCard(card, url)
  expect(proxy.supportedInterfaces).toEqual([
    { url, protocolVersion: '1.0', protocolBinding: 'JSONRPC' },
    { url: url + 'rest', protocolVersion: '1.0', protocolBinding: 'HTTP+JSON' },
    { url: expect.any(String), protocolVersion: '1.0', protocolBinding: 'GRPC', tenant: 'a.b' },
  ])
  expect(proxy.capabilities).toEqual({
    streaming: true,
    pushNotifications: false,
    extendedAgentCard: false,
  })
  expect(proxy).not.toHaveProperty('signatures')
  expect(proxy.skills[0].securityRequirements).toEqual([{ schemes: { Bearer: { list: [] } } }])
  expect(JSON.stringify(proxy)).not.toMatch(/Private|tenant-a|example.org/)
  expect(card.signatures).toHaveLength(1)
  expect(parseCard(JSON.stringify(proxy)).card).toEqual(proxy)
})
test('发现、请求和激活只使用已声明的公开标识，必需扩展在发送前校验', () => {
  const uri = 'https://example.org/echo/v1'
  const other = 'https://example.org/format/v1'
  const extensions = [
    { uri, required: true, description: 'private text', params: { token: 'secret' } },
    { uri: other },
    { uri: endpoint.url },
    { uri: 'https://user:pass@example.org/extension' },
    { uri: 'https://127.0.0.1/rpc' },
    { uri: 'https://service.internal/extension' },
    { uri: 'https://example.org/extension?token=secret' },
  ]
  const agent = { ...card, capabilities: { streaming: true, extensions } }
  expect(proxyCard(agent, 'https://gateway.test/').capabilities.extensions).toEqual([
    { uri, required: true },
    { uri: other },
  ])
  const method = 'SendStreamingMessage'
  expect(() => negotiateExtensions(agent, other, method)).toThrow(/Required extension/)
  expect(() => negotiateExtensions(agent, [uri], method)).toThrow()
  const pair = negotiateExtensions(agent, [uri, uri, endpoint.url].join(', '), method)
  expect(pair.extensions).toBe(uri)
  expect(pair.activated([other, uri, endpoint.url].join(','))).toBe(uri)
  expect(pair.activated(other)).toBe('')
  expect(negotiateExtensions(agent, undefined, 'CancelTask').extensions).toBe('')
  expect(
    previewCard({
      ...card,
      capabilities: { extensions: [{ uri: 'https://localhost/auth', required: true }] },
    }).reason,
  ).toMatch(/必需扩展/)
})
test('仅转发声明的版本、租户和操作，拒绝推送配置', () => {
  const input = { id: 1, jsonrpc: '2.0' as const, method: 'GetTask', params: { id: 't' } }
  expect(parseRequest(input, '1.0', card).params).toEqual({ id: 't', tenant: 'tenant-a' })
  for (const version of [undefined, '0.3', '2.0'])
    expect(() => parseRequest(input, version, card)).toThrow('Version')
  expect(() => parseRequest({ ...input, params: { id: 't', tenant: 'b' } }, '1.0', card)).toThrow(
    'params',
  )
  expect(() => parseRequest({ ...input, method: 'tasks/get' }, '1.0', card)).toThrow('Method')
  expect(() =>
    parseRequest(
      {
        ...input,
        method: 'SendMessage',
        params: {
          message: { role: 'ROLE_USER', messageId: 'a', parts: [{ text: 'hello' }] },
          configuration: { taskPushNotificationConfig: { url: 'http://localhost/' } },
        },
      },
      '1.0',
      card,
    ),
  ).toThrow('Push')
})
test('流式首帧与后续事件分别校验，订阅可刷新同一任务的快照', () => {
  const task = { id: 't', contextId: 'c', status: { state: 'TASK_STATE_WORKING' } }
  const statusUpdate = { taskId: 't', contextId: 'c', status: task.status }
  const message = { messageId: 'm', role: 'ROLE_AGENT', parts: [{ text: 'hi' }] }
  const send = 'SendStreamingMessage'
  const watch = 'SubscribeToTask'
  expect(inspectResult(send, { message }).kind).toBe('message')
  expect(inspectResult(watch, { task }, false).kind).toBe('task')
  expect(inspectResult(send, { statusUpdate }, false).state).toBe('TASK_STATE_WORKING')
  expect(() => inspectResult(send, { statusUpdate })).toThrow()
  expect(() => inspectResult(send, { task }, false)).toThrow()
  expect(() => inspectResult(send, { task, message })).toThrow()
  expect(() => inspectResult(watch, { message })).toThrow()
  expect(() => inspectResult(watch, { artifactUpdate: statusUpdate }, false)).toThrow()
})
test('上游凭证或平台密钥不能出现在代理响应或卡片', () => {
  const secret = 'shu_agent_' + 'a'.repeat(43)
  expect(() =>
    decodeReply(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { message: secret } }), 1),
  ).toThrow()
  expect(() => parseCard(JSON.stringify({ ...card, description: secret }))).toThrow()
  expect(() =>
    decodeReply(
      JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'Bearer private' } }),
      1,
      { secrets: ['private'] },
    ),
  ).toThrow()
})
test('卡片与 RPC 独立放行，上游仅接收服务凭证，禁止跳转', async () => {
  let received = ''
  const server = createServer((req, res) => {
    received = req.headers.authorization ?? ''
    res.writeHead(302, { Location: '/other' }).end()
  }).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw new Error()
    const url = new URL('http://127.0.0.1:' + addr.port + '/rpc')
    const post = () =>
      connect(url, AbortSignal.timeout(1500), {
        body: '{}',
        auth: { headers: { Authorization: 'Bearer private' } },
      })
    vi.stubEnv('TRUSTED_AGENT_CARD_URLS', url.href)
    await expect(post()).rejects.toThrow('网络策略')
    await expect(grpcAddress(url)).rejects.toThrow('网络策略')
    vi.stubEnv('TRUSTED_AGENT_RPC_URLS', url.href)
    await expect(grpcAddress(url)).resolves.toBe('ipv4:127.0.0.1:' + addr.port)
    await expect(grpcAddress(new URL('/other', url))).rejects.toThrow('网络策略')
    const reply = await post()
    expect(reply.statusCode).toBe(302)
    expect(received).toBe('Bearer private')
    reply.destroy()
  } finally {
    vi.unstubAllEnvs()
    server.close()
  }
})

test('REST 使用已选租户和单段任务地址，错误码可跨协议转换', () => {
  expect(restRequest('GetTask', { tenant: 'a b', id: 'x?y', historyLength: 0 })).toEqual({
    method: 'GET',
    path: '/a%20b/tasks/x%3Fy?historyLength=0',
  })
  expect(() => restRequest('GetTask', { id: '..' })).toThrow()
  expect(() => restRequest('GetExtendedAgentCard', { tenant: '../admin' })).toThrow()
  const { status, body } = restError({ code: -32001, message: 'Task not found' })
  expect(status).toBe(404)
  expect(() => readRest(JSON.stringify(body), status)).toThrow(
    expect.objectContaining({ code: -32001 }),
  )
})
