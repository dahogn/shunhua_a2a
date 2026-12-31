import { GetTaskRequest, SendMessageRequest, Task, TaskState } from '@a2a-js/sdk'
import { A2AService } from '@a2a-js/sdk/server/grpc'
import * as grpc from '@grpc/grpc-js'
import { expect, test } from '@playwright/test'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'

const headers = { 'X-Shunhua': 'web' }
const auth = (key: string) => ({ Authorization: 'Bearer ' + key, 'A2A-Version': '1.0' })

test('个人和 Agent 密钥逐次验证有效期与撤销，轮换保留原任务归属', async ({ request, baseURL }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  const { space, base, post, issue, dispose } = await gatewaySpace(request, '密钥有效期')
  const { rpc, token, server, received } = await protocolAgent(5230)
  let client: grpc.Client | undefined
  try {
    const registry = base + '/registry'
    const { id: target } = await post(registry, {
      cardUrl: new URL('/.well-known/agent-card.json', rpc).href,
      upstream: { mode: 'bearer', token, url: rpc },
    })
    const { id: caller } = await post(registry, { name: '委托方' })
    const agent = registry + '/' + caller
    const personal = base + '/me/key'
    const catalog = '/spaces/' + space + '/agents'
    const url = baseURL + catalog + '/' + target + '/'
    const card = url + '.well-known/agent-card.json'
    const metadata = async (path: string) => {
      const info = await (await request.get(path === personal ? path : registry)).json()
      return path === personal ? info : info.find((entry: { id: string }) => entry.id === caller)
    }
    const tasks = await Promise.all(
      [personal, agent + '/key'].map(async (path) => {
        expect((await metadata(path)).keyStatus).toBe('missing')
        const key = await issue(path)
        const info = await metadata(path)
        expect(info.keyStatus).toBe('active')
        expect(Date.parse(info.keyExpiresAt) - Date.parse(info.keyCreatedAt)).toBe(90 * 86400000)
        for (const ttlSeconds of [0, -1, '60']) {
          const invalid = await request.post(path, { headers, data: { ttlSeconds } })
          expect(invalid.status()).toBe(400)
        }
        // 无效签发请求不能覆盖仍有效的密钥。
        const sdk = await sdkClient(url, key)
        const input = SendMessageRequest.fromJSON({
          message: { messageId: 'stream', role: 'ROLE_USER', parts: [{ text: '开始' }] },
        })
        let id = ''
        for await (const event of sdk.sendMessageStream(input))
          if (event.payload?.$case === 'task') id = event.payload.value.id
        expect(id).toBeTruthy()
        return { path, key, id }
      }),
    )
    expect(tasks[0].id).not.toBe(tasks[1].id)

    // 在同一 HTTP/2 连接切换身份，检查每次 RPC 的授权。
    const proxy = await (await request.get(card, { headers: auth(tasks[0].key) })).json()
    const binary = proxy.supportedInterfaces.find(
      (entry: { protocolBinding: string }) => entry.protocolBinding === 'GRPC',
    )
    const address = new URL(binary.url)
    expect(address.hostname).toBe('127.0.0.1')
    const Client = grpc.makeGenericClientConstructor(A2AService, 'A2AService')
    const connection = new Client(address.host, grpc.credentials.createInsecure())
    client = connection
    const lookup = (key: string, id: string) => {
      const meta = new grpc.Metadata()
      meta.set('authorization', 'Bearer ' + key)
      meta.set('a2a-version', '1.0')
      return new Promise<Task>((resolve, reject) =>
        connection.getTask(
          GetTaskRequest.fromJSON({ id, tenant: binary.tenant }),
          meta,
          (err: grpc.ServiceError | null, value: Task) => (err ? reject(err) : resolve(value)),
        ),
      )
    }
    const denied = async (key: string, id: string) => {
      const headers = auth(key)
      const responses = await Promise.all([
        request.get(catalog, { headers }),
        request.get(card, { headers }),
        request.post(url, {
          headers,
          data: { jsonrpc: '2.0', id: 1, method: 'GetTask', params: { id } },
        }),
      ])
      expect(responses.map((r) => r.status())).toEqual([401, 401, 401])
      await expect(lookup(key, id)).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED })
    }

    const rotate = async (path: string, ttlSeconds: number | null): Promise<string> => {
      await post(path, { ttlSeconds })
      return (await post(path + '/reveal')).key
    }
    await Promise.all(
      tasks.map(async ({ path, key, id }) => {
        const short = await rotate(path, 2)
        const info = await metadata(path)
        expect(info.keyStatus).toBe('active')
        expect(Date.parse(info.keyExpiresAt) - Date.parse(info.keyCreatedAt)).toBe(2000)
        expect((await request.get(catalog, { headers: auth(short) })).status()).toBe(200)
        await expect(lookup(short, id)).resolves.toMatchObject({
          id,
          status: { state: TaskState.TASK_STATE_COMPLETED },
        })
        await denied(key, id)
        await expect
          .poll(async () => (await metadata(path)).keyStatus, {
            intervals: [500, 1000],
            timeout: 8000,
          })
          .toBe('expired')
        expect((await request.post(path + '/reveal', { headers })).status()).toBe(404)
        await denied(short, id)

        const renewed = await rotate(path, null)
        expect(await metadata(path)).toMatchObject({
          keyStatus: 'active',
          keyExpiresAt: null,
          keyRevokedAt: null,
        })
        if (path !== personal) {
          const setDisabled = (disabled: boolean) =>
            request.patch(agent, { headers, data: { disabled } })
          expect((await setDisabled(true)).ok()).toBe(true)
          expect((await metadata(path)).keyStatus).toBe('paused')
          for (const suffix of ['', '/reveal'])
            expect((await request.post(path + suffix, { headers })).status()).toBe(409)
          await denied(renewed, id)
          expect((await setDisabled(false)).ok()).toBe(true)
          expect((await metadata(path)).keyStatus).toBe('active')
        }
        const sdk = await sdkClient(url, renewed, true)
        await expect(sdk.getTask(GetTaskRequest.fromJSON({ id }))).resolves.toMatchObject({ id })
        expect((await request.delete(path, { headers })).ok()).toBe(true)
        const revoked = await metadata(path)
        expect(revoked.keyStatus).toBe('revoked')
        expect(Number.isFinite(Date.parse(revoked.keyRevokedAt))).toBe(true)
        expect((await request.post(path + '/reveal', { headers })).status()).toBe(404)
        await denied(renewed, id)
      }),
    )

    expect(received.map(({ method }) => method)).toEqual([
      'SendStreamingMessage',
      'SendStreamingMessage',
      'GetTask',
      'GetTask',
      'GetTask',
      'GetTask',
    ])
    const logs = await (await request.get(base + '/invocations')).json()
    expect(logs.total).toBe(received.length)
  } finally {
    client?.close()
    server.close()
    server.closeAllConnections()
    await dispose()
  }
})
