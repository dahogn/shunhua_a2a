import { once } from 'node:events'
import http, { createServer } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { text } from 'node:stream/consumers'
import { expect, test, vi } from 'vitest'
import { connect, grpcAddress, oauthTokenFetch } from '../src/download.js'
import { closeHttpConnections } from '../src/http-pool.js'

const lookup = vi.hoisted(() => vi.fn())
vi.mock('node:dns/promises', () => ({ lookup }))

test('内网 HTTP 放行逐次核实所有 DNS 结果，公网拒绝明文凭证，OAuth 仅允许回环明文', async () => {
  const url = new URL('http://agent.test:9999/rpc')
  const signal = AbortSignal.timeout(3000)
  const request = vi.spyOn(http, 'request').mockImplementation(() => {
    throw new Error('unexpected HTTP request')
  })
  try {
    vi.stubEnv('TRUSTED_AGENT_RPC_URLS', url.href)
    vi.stubEnv('TRUSTED_AGENT_CARD_URLS', url.href)
    vi.stubEnv('TRUSTED_OAUTH_TOKEN_URLS', url.href)
    const docker = { family: 4, address: '172.18.0.4' }
    lookup.mockResolvedValue([docker])
    await expect(grpcAddress(url)).resolves.toBe('ipv4:172.18.0.4:9999')
    await expect(oauthTokenFetch(url.href, { method: 'POST', body: 'test' })).rejects.toMatchObject(
      { reason: 'POLICY' },
    )
    for (const publicIp of [
      { family: 4, address: '1.1.1.1' },
      { family: 6, address: '::ffff:1.1.1.1' },
    ]) {
      lookup.mockResolvedValue([docker, publicIp])
      await expect(grpcAddress(url)).rejects.toMatchObject({ reason: 'POLICY' })
      await expect(
        connect(url, signal, { card: true, auth: { headers: { 'X-Key': 'test' } } }),
      ).rejects.toMatchObject({ reason: 'POLICY' })
      await expect(
        connect(url, signal, { body: '{}', auth: { query: { key: 'test' } } }),
      ).rejects.toMatchObject({ reason: 'POLICY' })
    }
    expect(request).not.toHaveBeenCalled()
  } finally {
    lookup.mockReset()
    request.mockRestore()
    vi.unstubAllEnvs()
  }
})

test('HTTP 每次检查 DNS，按服务版本隔离空闲连接，逐次设置凭证，慢响应不受空闲回收影响', async () => {
  const sockets = new Set<Socket>()
  const calls: Socket[] = []
  const local = { family: 4, address: '127.0.0.1' }
  lookup.mockResolvedValue([local])
  const send = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const server = createServer(async (req, res) => {
    calls.push(req.socket)
    const body = await text(req)
    if (body === 'last') {
      started.resolve()
      await send.promise
    }
    const token = body === 'first' || body === 'new'
    const valid = token
      ? req.headers.authorization === 'Bearer ' + body
      : !req.headers.authorization
    res.end(valid && req.headers.host?.startsWith('service.test:') ? 'ok' : 'wrong headers')
  }).listen(0, '127.0.0.1')
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  try {
    await once(server, 'listening')
    const url = new URL('http://service.test:' + (server.address() as AddressInfo).port + '/rpc')
    vi.stubEnv('TRUSTED_AGENT_RPC_URLS', url.href)
    const call = async (key: string, body: string, token?: string) => {
      const connected = vi.fn()
      const res = await connect(url, AbortSignal.timeout(5000), {
        pool: { key, idleMs: 300 },
        body,
        auth: token ? { headers: { Authorization: 'Bearer ' + token } } : undefined,
        connected,
      })
      expect(await text(res)).toBe('ok')
      expect(connected).toHaveBeenCalledOnce()
    }
    await call('a', 'first', 'first')
    await call('a', 'anonymous')
    expect(calls[0] === calls[1]).toBe(true)
    // 同一域名已有热连接，收紧策略后仍需拦住私网解析结果。
    vi.stubEnv('TRUSTED_AGENT_RPC_URLS', '')
    await expect(call('a', 'blocked')).rejects.toMatchObject({ reason: 'POLICY' })
    vi.stubEnv('TRUSTED_AGENT_RPC_URLS', url.href)
    lookup.mockResolvedValue([local, { family: 4, address: '127.0.0.2' }])
    await call('a', 'new', 'new')
    await call('b', 'anonymous')
    expect(calls[1] === calls[2]).toBe(false)
    expect(calls[2] === calls[3]).toBe(false)
    const last = call('b', 'last')
    await started.promise
    expect(lookup).toHaveBeenCalledTimes(6)
    expect(calls[3] === calls[4]).toBe(true)
    await vi.waitFor(() => expect(sockets.size).toBe(1))
    send.resolve()
    await last
    await vi.waitFor(() => expect(sockets.size).toBe(0))
    expect(calls).toHaveLength(5)
  } finally {
    send.resolve()
    closeHttpConnections()
    server.close()
    server.closeAllConnections()
    vi.unstubAllEnvs()
  }
})
