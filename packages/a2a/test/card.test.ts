import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { parseCard, fetchCard, previewCard } from '../src/card.js'
import { proxyCard, service } from '../src/rpc.js'
import { mixedSendResult } from '../src/legacy.js'

const botpolis = JSON.parse(readFileSync(new URL('./botpolis.json', import.meta.url), 'utf8'))

const valid = {
  name: '计数',
  description: '统计文本',
  version: 'v1',
  supportedInterfaces: [
    { url: 'https://example.test/rpc', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
  ],
  capabilities: { streaming: true },
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  skills: [{ id: 'count', name: '统计', description: '计数', tags: ['写作'] }],
  securitySchemes: { auth: { httpAuthSecurityScheme: { scheme: 'bearer' } } },
  securityRequirements: [{ schemes: { auth: { list: [] } } }],
}

test('解析卡片并保留完整 JSON，只索引可搜索内容', () => {
  const { card, search } = parseCard(JSON.stringify(valid))
  expect(card).toEqual(valid)
  expect(search).toContain('写作')
  expect(search).not.toContain('bearer')
})

test('表单只取可用的内联输入定义，跳过远程引用、歧义、未知扩展和输出', () => {
  const mediaType = 'application/vnd.count+json'
  const schema = { type: 'object', properties: { limit: { type: 'integer' } } }
  const entry = { mediaType, schema }
  function preview(schemas: unknown[]) {
    const params = { schemas, private: 'private-field' }
    const uri = 'https://a2a-protocol.org/extensions/media-type-schemas/v1'
    const { card } = parseCard(
      JSON.stringify({
        ...valid,
        defaultInputModes: [mediaType.toUpperCase()],
        capabilities: {
          extensions: [
            { uri: 'urn:other', params: { schemas: [entry] } },
            { uri, params },
          ],
        },
      }),
    )
    expect(proxyCard(card, 'https://gateway.test/').capabilities.extensions).toEqual([{ uri }])
    const view = previewCard(card)
    expect(JSON.stringify(view)).not.toContain('private-field')
    return view.forms
  }
  expect(preview([entry])).toEqual([entry])
  expect(preview([entry, entry])).toEqual([])
  expect(preview([{ ...entry, mediaType: 'application/json' }])).toEqual([])
  expect(preview([{ mediaType, url: 'https://example.test/schema' }])).toEqual([])
  for (const invalid of [
    { ...schema, required: ['other'] },
    { ...schema, required: 'limit' },
    { ...schema, $ref: 'https://example.test/schema' },
    { ...schema, properties: { query: { type: 'string', pattern: '.*' } } },
    { ...schema, properties: { constructor: { type: 'string' } } },
  ])
    expect(preview([{ mediaType, schema: invalid }])).toEqual([])
})

test.each([
  { name: ' ' },
  { description: 1 },
  { capabilities: undefined },
  { skills: [{}] },
  { skills: [...valid.skills, ...valid.skills] },
  {
    supportedInterfaces: [{ ...valid.supportedInterfaces[0], url: 'http://user:pw@example.test' }],
  },
  { supportedInterfaces: [{ ...valid.supportedInterfaces[0], url: 'file:///tmp/rpc' }] },
  { supportedInterfaces: [] },
  { iconUrl: 'javascript:alert(1)' },
  { documentationUrl: 'https://user:pw@example.test/doc' },
  { defaultInputModes: undefined },
  { securityRequirements: [{ schemes: { auth: 55 } }] },
  { name: '\0' },
])('拒绝无效卡片 %j', (patch) => {
  expect(() => parseCard(JSON.stringify({ ...valid, ...patch }))).toThrow('A2A')
})

test('混合卡片按 supportedInterfaces 顺序选择，网关对外只发布空间接口', () => {
  const first = { ...valid.supportedInterfaces[0], tenant: 'test-tenant' }
  const { card } = parseCard(
    JSON.stringify({
      ...botpolis,
      supportedInterfaces: [
        { ...first, protocolBinding: 'GRPC' },
        first,
        ...botpolis.supportedInterfaces,
      ],
      skills: botpolis.skills.map((s: object) => ({
        ...s,
        security: [{ botpolisKey: [] }],
        metadata: { url: botpolis.url },
      })),
      capabilities: { extensions: [{ uri: 'urn:test', params: { url: botpolis.url } }] },
      extra: { route: botpolis.url },
    }),
  )
  const view = previewCard(card)
  expect(view.reason).toBeNull()
  expect(view.selectedIndex).toBe(0)
  expect(view.schemes.botpolisKey.bearer).toBe(true)
  expect(service(card)).toEqual({ ...first, protocolBinding: 'GRPC' })
  const url = 'https://gateway.test/spaces/a/agents/b/'
  const proxy = proxyCard(card, url)
  expect(proxy.supportedInterfaces).toEqual([
    { url, protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
    { url: url + 'rest', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' },
    { url: expect.any(String), protocolBinding: 'GRPC', protocolVersion: '1.0', tenant: 'a.b' },
  ])
  expect(proxy.skills).toMatchObject(botpolis.skills)
  expect(JSON.stringify(proxy)).not.toMatch(
    /botpolis\.ai\/a2a|example\.test|botpolisKey|additionalInterfaces|preferredTransport|test-tenant|0\.3\.0/,
  )
})

test('0.3 主接口、备选接口与混合声明按顺序选取，对外仅发布 1.0', () => {
  const old = { ...botpolis, supportedInterfaces: [] }
  expect(service(old).protocolVersion).toBe('0.3.0')
  expect(service(botpolis).protocolVersion).toBe('1.0')
  const alternate = { ...old, preferredTransport: 'GRPC', url: 'https://example.test/grpc' }
  expect(previewCard(alternate).selectedIndex).toBe(1)
  expect(service(alternate).url).toBe(botpolis.url)
  const first = { ...valid.supportedInterfaces[0], protocolVersion: '0.3' }
  const mixed = { ...botpolis, supportedInterfaces: [first, ...botpolis.supportedInterfaces] }
  expect(service(mixed)).toEqual(first)
  expect(
    previewCard({ ...mixed, security: [{ botpolisKey: [] }], securityRequirements: [] }),
  ).toMatchObject({ anonymous: false, reason: null })
  expect(proxyCard(mixed, 'https://gateway.test/').supportedInterfaces).toEqual([
    { url: 'https://gateway.test/', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
    { url: 'https://gateway.test/rest', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' },
  ])
})

test('混合接口返回的 0.3 裸消息通过官方解码，保留原生响应并拒绝无效角色', () => {
  const message = {
    kind: 'message',
    messageId: 'm',
    role: 'agent',
    parts: [{ kind: 'text', text: 'ok' }],
  }
  const native = { message: { messageId: 'm', role: 'ROLE_AGENT', parts: [{ text: 'ok' }] } }
  expect(mixedSendResult(message)).toEqual(native)
  expect(mixedSendResult(native)).toBe(native)
  expect(() => mixedSendResult({ ...message, role: 'unknown' })).toThrow()
})

test.each(['0.2.0', 'CUSTOM'])('只声明 %s 时可预览但不可转发', (kind) => {
  const { card } = parseCard(
    JSON.stringify(
      kind === '0.2.0'
        ? { ...botpolis, protocolVersion: kind, supportedInterfaces: undefined }
        : {
            ...valid,
            supportedInterfaces: [{ ...valid.supportedInterfaces[0], protocolBinding: kind }],
          },
    ),
  )
  const preview = previewCard(card)
  expect(preview.selectedIndex).toBeNull()
  expect(preview.reason).toContain(kind)
  expect(preview.card.skills.length).toBeGreaterThan(0)
  expect(() => service(card)).toThrow()
  expect(() => proxyCard(card, 'https://gateway.test/')).toThrow()
})

test('认证方案按要求组合，空方案允许匿名，预览排除私有参数', () => {
  expect(previewCard(valid)).toMatchObject({ anonymous: false, reason: null })
  expect(previewCard(botpolis)).toMatchObject({ anonymous: true, reason: null })
  const securitySchemes = {
    ...valid.securitySchemes,
    oauth: { oauth2SecurityScheme: { flows: { private: 'hidden' } } },
    key: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
  }
  const schemes = { auth: {}, oauth: { list: ['read'] } }
  const view = previewCard({ ...valid, securitySchemes, securityRequirements: [{ schemes }] })
  expect(view.reason).toContain('强制认证')
  expect(view.schemes.oauth.type).toBe('oauth2')
  expect(JSON.stringify(view)).not.toContain('hidden')
  expect(
    previewCard({ ...valid, securitySchemes, securityRequirements: [{ schemes }, { schemes: {} }] })
      .reason,
  ).toBeNull()
  expect(
    previewCard({ ...valid, securityRequirements: [{ schemes }, { schemes: {} }] }).anonymous,
  ).toBe(true)
  expect(previewCard({ ...botpolis, securitySchemes, security: [{ key: [] }] }).reason).toBeNull()
})

test.each([
  'file:///tmp/a',
  'https://user:pw@example.test/a',
  'https://example.test/?token=123',
  'http://127.1/',
  'http://localhost/',
  'http://[::1]/',
  'http://[::ffff:127.0.0.1]/',
  'http://169.254.169.254/',
  'http://10.0.0.1/',
  'http://[fd00::1]/',
])('拒绝受限 URL %s', async (url) => {
  await expect(fetchCard(url)).rejects.toThrow(/地址/)
})

test('仅放行确切地址，限制响应大小并拒绝跳转', async () => {
  let hits = 0
  const server = createServer((req, res) => {
    hits++
    if (req.url === '/large') return res.end(' '.repeat(512 * 1024) + JSON.stringify(valid))
    if (req.url === '/jump') return res.writeHead(302, { Location: '/card' }).end()
    res.end(req.headers['a2a-version'] === '1.0' ? JSON.stringify(valid) : '')
  }).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error()
    const base = 'http://127.0.0.1:' + address.port
    vi.stubEnv(
      'TRUSTED_AGENT_CARD_URLS',
      ['/large', '/jump', '/card'].map((p) => base + p).join(','),
    )
    await expect(fetchCard(base + '/large')).rejects.toThrow('512')
    await expect(fetchCard(base + '/jump')).rejects.toThrow('获取')
    await expect(fetchCard(base + '/other')).rejects.toThrow('网络策略')
    expect((await fetchCard(base + '/card')).card).toEqual(valid)
    const local = 'http://lab-check.invalid:' + address.port
    vi.stubEnv('TRUSTED_AGENT_LOOPBACK_HOSTS', 'lab-check.invalid')
    vi.stubEnv('TRUSTED_AGENT_CARD_URLS', local + '/card')
    expect((await fetchCard(local + '/card')).card).toEqual(valid)
    await expect(fetchCard(local + '/other')).rejects.toThrow()
    expect(hits).toBe(4)
  } finally {
    vi.unstubAllEnvs()
    server.close()
  }
})
