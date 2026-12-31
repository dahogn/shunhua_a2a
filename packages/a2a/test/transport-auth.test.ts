import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import { AgentCard } from '@a2a-js/sdk'
import { A2AService, type grpcService } from '@a2a-js/sdk/server/grpc'
import * as grpc from '@grpc/grpc-js'
import { expect, onTestFinished, test, vi } from 'vitest'
import { connect, download, oauthTokenFetch } from '../src/download.js'
import { grpcResult } from '../src/grpc.js'
import { fetchExtendedCard, proxyCard } from '../src/rpc.js'
import { containsCredential } from '../src/transport.js'

test('取令牌使用独立地址许可，保留表单及认证头，拒绝跳转和超长响应', async () => {
  let attempts = 0
  const server = createServer(async (req, res) => {
    attempts++
    if (
      req.headers['content-type'] !== 'application/x-www-form-urlencoded' ||
      req.headers.authorization !== 'Basic mock' ||
      (await text(req)) !== 'grant_type=client_credentials&scope=read+write'
    ) {
      res.writeHead(400).end()
      return
    }
    if (attempts === 2) res.writeHead(307, { Location: '/' }).end()
    else if (attempts === 3) res.end('x'.repeat(512 * 1024 + 1))
    else res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"expires_in":60}')
  }).listen(0, '127.0.0.1')
  onTestFinished(() => {
    vi.unstubAllEnvs()
    server.close()
    server.closeAllConnections()
  })
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/oauth'
  vi.stubEnv('TRUSTED_AGENT_RPC_URLS', url)
  vi.stubEnv('TRUSTED_AGENT_CARD_URLS', url)
  const fetchToken = () =>
    oauthTokenFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic mock' },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'read write' }),
    })
  await expect(fetchToken()).rejects.toMatchObject({ reason: 'POLICY' })
  vi.stubEnv('TRUSTED_OAUTH_TOKEN_URLS', url)
  expect(await (await fetchToken()).json()).toEqual({ expires_in: 60 })
  await expect(fetchToken()).rejects.toMatchObject({ reason: 'POLICY' })
  await expect(fetchToken()).rejects.toThrow('512 KiB')
  expect(attempts).toBe(3)
})

test('HTTP 组合认证覆盖卡片、REST 和回显防护，健康探测不发送业务凭证', async () => {
  const requests: unknown[] = []
  const server = createServer((req, res) => {
    requests.push([req.url, req.headers['x-api-key'], req.headers.cookie])
    res.writeHead(requests.length === 1 ? 401 : 403).end()
  }).listen(0, '127.0.0.1')
  onTestFinished(() => {
    vi.unstubAllEnvs()
    server.close()
    server.closeAllConnections()
  })
  await once(server, 'listening')
  const url = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/rpc')
  vi.stubEnv('TRUSTED_AGENT_RPC_URLS', url.href)
  vi.stubEnv('TRUSTED_AGENT_CARD_URLS', url.href)
  const auth = { headers: { 'X-API-Key': 'one', Cookie: 'session=two' }, query: { key: 'a+/b' } }
  await expect(download(url, auth)).rejects.toMatchObject({ reason: 'AUTH' })
  const rest = { method: 'GET', path: '/tasks?pageSize=4' }
  await expect(download(url, auth, undefined, false, rest)).rejects.toMatchObject({
    reason: 'UPSTREAM_DENIED',
  })
  const signal = AbortSignal.timeout(4000)
  await expect(
    connect(url, signal, { auth: { query: { pageSize: 'conflict' } }, rest }),
  ).rejects.toMatchObject({ reason: 'POLICY' })
  await expect(grpcResult(url, 'GetTask', {}, { auth, signal })).rejects.toMatchObject({
    reason: 'POLICY',
  })
  const probe = await connect(url, signal, { probe: true, auth })
  probe.destroy()
  expect(requests).toEqual([
    ['/rpc?key=a%2B%2Fb', 'one', 'session=two'],
    ['/rpc/tasks?pageSize=4&key=a%2B%2Fb', 'one', 'session=two'],
    ['/rpc', undefined, undefined],
  ])
  expect(
    containsCredential(JSON.stringify({ text: 'abc"xyz' }), { secrets: ['first', 'abc"xyz'] }),
  ).toBe(true)
  expect(containsCredential('/rpc?key=a+b%21', { query: { key: 'a b!' } })).toBe(true)
})

test('gRPC 扩展卡片校验租户和组合元数据，拒绝凭证回显，对外卡片只声明网关认证', async () => {
  const server = new grpc.Server()
  onTestFinished(() => {
    server.forceShutdown()
    vi.unstubAllEnvs()
  })
  const key = 'test-api-secret'
  const token = 'test-access-token'
  const headers = { 'X-API-Key': key, Authorization: 'Bearer ' + token }
  const auth = { headers, secrets: [key, token] }
  let description = 'Extended service'
  const card = {
    name: 'Service',
    description: 'Public service',
    version: '1',
    capabilities: { extendedAgentCard: true },
    supportedInterfaces: [
      { protocolBinding: 'GRPC', protocolVersion: '1.0', url: '', tenant: 'tenant-a' },
    ],
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [{ id: 'search', name: 'Search', description: 'Search records', tags: ['search'] }],
  }
  server.addService(A2AService, {
    getExtendedAgentCard(call, done) {
      if (call.metadata.get('authorization')[0] !== headers.Authorization)
        return done({ code: grpc.status.UNAUTHENTICATED })
      if (call.metadata.get('x-api-key')[0] !== key || call.request.tenant !== 'tenant-a')
        return done({ code: grpc.status.PERMISSION_DENIED })
      done(
        null,
        AgentCard.fromJSON({
          ...card,
          description,
          securitySchemes: {
            Private: { apiKeySecurityScheme: { location: 'header', name: 'X-API-Key' } },
          },
          securityRequirements: [{ schemes: { Private: {} } }],
        }),
      )
    },
  } satisfies Partial<ReturnType<typeof grpcService>>)
  const port = await new Promise<number>((resolve, reject) =>
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, port) =>
      err ? reject(err) : resolve(port),
    ),
  )
  const url = 'http://127.0.0.1:' + port + '/'
  card.supportedInterfaces[0].url = url
  vi.stubEnv('TRUSTED_AGENT_RPC_URLS', url)
  await expect(fetchExtendedCard(card, url)).rejects.toMatchObject({ reason: 'AUTH' })
  await expect(
    fetchExtendedCard(card, url, { headers: { Authorization: headers.Authorization } }),
  ).rejects.toMatchObject({ reason: 'UPSTREAM_DENIED' })
  const result = await fetchExtendedCard(card, url, auth)
  expect(result.card.description).toBe(description)
  expect(result.card.securitySchemes).toHaveProperty('Private')
  const proxy = proxyCard(result.card, 'https://gateway.test/')
  expect(Object.keys(proxy.securitySchemes!)).toEqual(['Bearer'])
  expect(JSON.stringify(proxy)).not.toMatch(/X-API-Key|Private|tenant-a|127\.0\.0\.1/)
  for (const secret of auth.secrets) {
    description = 'Echo ' + secret
    await expect(fetchExtendedCard(card, url, auth)).rejects.toThrow('扩展卡片包含凭证')
  }
})
