/* global console, URL, Buffer */
import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { expect, request } from '@playwright/test'
import * as grpc from '@grpc/grpc-js'
import { A2AService } from '@a2a-js/sdk/server/grpc'
import { GetTaskRequest, SendMessageRequest, StreamResponse, TaskState } from '@a2a-js/sdk'
import { TaskNotFoundError } from '@a2a-js/sdk/errors'
import { share, proxy } from '../connector/peer.ts'
import { sdkClient } from '../e2e/sdk-client.ts'

const headers = { 'X-Shunhua': 'web' }
const input = (text) =>
  SendMessageRequest.fromJSON({
    message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text }] },
  })
async function read(response) {
  const res = await response
  expect(res.ok(), res.status() + ' ' + new URL(res.url()).pathname).toBe(true)
  return res.json().catch(() => null)
}
async function secureGet(card, grpcOrigin, root, key, taskId) {
  const endpoint = card.supportedInterfaces.find((e) => e.protocolBinding === 'GRPC')
  expect(new URL(endpoint.url).origin).toBe(grpcOrigin)
  const Client = grpc.makeGenericClientConstructor(A2AService, 'A2AService')
  const conn = new Client(
    new URL(endpoint.url).host,
    grpc.credentials.createSsl(Buffer.from(root)),
    { 'grpc.enable_http_proxy': 0 },
  )
  const metadata = new grpc.Metadata()
  metadata.set('authorization', 'Bearer ' + key)
  metadata.set('a2a-version', '1.0')
  try {
    return await new Promise((ok, fail) =>
      conn.getTask(
        GetTaskRequest.fromJSON({ tenant: endpoint.tenant, id: taskId }),
        metadata,
        { deadline: Date.now() + 10000 },
        (err, task) => (err ? fail(err) : ok(task)),
      ),
    )
  } finally {
    conn.close()
  }
}

export async function verifyRecovery({
  site,
  grpc: grpcOrigin,
  root,
  ip,
  loginIP,
  forwarded,
  trust,
  transfer,
}) {
  const cleanup = new AsyncDisposableStack()
  const session = async () => {
    const client = await request.newContext({ baseURL: site, timeout: 15000 })
    cleanup.defer(() => client.dispose())
    return client
  }
  try {
    const owner = await session()
    const post = (path, data = {}) => read(owner.post(path, { data, headers }))
    const get = (path) => read(owner.get(path))
    const login = { email: randomUUID() + '@example.test', password: randomUUID() }
    const account = await post('/api/auth/sign-up/email', { ...login, name: '部署验收' })
    const fake = '203.0.113.54'
    const signin = async () => {
      const client = await session()
      const auth = await read(
        client.post('/api/auth/sign-in/email', {
          headers: {
            ...headers,
            'X-Real-IP': fake,
            'X-Forwarded-For': fake,
            Forwarded: 'for=' + fake,
          },
          data: login,
        }),
      )
      expect(auth.user.id).toBe(account.user.id)
    }
    await signin()
    expect(await loginIP()).toBe(ip)
    await trust()
    await signin()
    const host = await loginIP()
    expect(isIP(host)).toBeTruthy()
    expect([ip, fake]).not.toContain(host)
    await forwarded(login)
    expect(await loginIP()).toBe('192.0.2.31')
    expect((await owner.get('/')).status()).toBe(200)
    expect(await (await owner.get('/llms.txt')).text()).toContain(site + '/docs/raw/')
    for (const path of ['/licenses.txt', '/docs/licenses.txt']) {
      const info = await owner.get(path)
      expect(info.headers()['content-type']).toContain('text/plain')
      expect((await info.text()).includes('MIT')).toBe(true)
    }
    console.log('HTTPS、Console、第三方声明和登录来源通过，可信代理配置前后均拒绝伪造地址')

    const { id: space } = await post('/api/spaces', { name: '隔离恢复' })
    const base = '/api/spaces/' + space
    const registry = base + '/registry'
    const issue = async (path) => {
      await post(path)
      return (await post(path + '/reveal')).key
    }
    const starter = await post(registry, {
      cardUrl: 'http://starter:4400/.well-known/agent-card.json',
    })
    const active = await post(registry, { name: '任务持有人' })
    const guest = await post(registry, { name: '仅可发现' })
    const keyPath = registry + '/' + active.id + '/key'
    const key = await issue(keyPath)
    const limited = await issue(registry + '/' + guest.id + '/key')
    const personal = await issue(base + '/me/key')
    const peer = await share(
      await session(),
      site,
      space,
      starter.id,
      async (email) => (await post(base + '/invitations', { email })).id,
    )
    cleanup.defer(peer.stop)
    const acl = registry + '/' + peer.id + '/access'
    const shared = { caller: '*', discover: true, invoke: true, observe: true, readBody: true }
    await read(
      owner.put(acl, {
        headers,
        data: {
          revision: (await get(acl)).revision,
          rules: [
            shared,
            {
              caller: 'agent:' + guest.id,
              discover: true,
              invoke: false,
              observe: false,
              readBody: false,
            },
          ],
        },
      }),
    )
    const membership = async () =>
      (await get('/api/me')).memberships.find((m) => m.space.id === space)
    await read(
      owner.patch(base + '/retention', {
        headers,
        data: {
          revision: (await membership()).space.accessRevision,
          retentionSeconds: 0,
        },
      }),
    )
    const route = '/spaces/' + space + '/agents/'
    const url = site + route + peer.id + '/'
    const client = await sdkClient(url, key)
    const frames = []
    for await (const frame of client.sendMessageStream(input('生成样例产物')))
      frames.push(StreamResponse.toJSON(frame))
    expect(frames).toMatchObject([
      { task: { status: { state: 'TASK_STATE_WORKING' } } },
      { artifactUpdate: { artifact: { parts: [{ text: '舜' }] } } },
      { artifactUpdate: { artifact: { parts: [{ text: '华' }] }, append: true, lastChunk: true } },
      { statusUpdate: { status: { state: 'TASK_STATE_COMPLETED' } } },
    ])
    const taskId = frames[0].task.id
    const completed = { id: taskId, status: { state: TaskState.TASK_STATE_COMPLETED } }
    expect(
      await secureGet(await client.getAgentCard(), grpcOrigin, root, key, taskId),
    ).toMatchObject(completed)
    const records = base + '/invocations?order=asc'
    const before = await get(records)
    expect(before.items).toMatchObject([
      {
        caller: 'agent:' + active.id,
        clientBinding: 'JSONRPC',
        method: 'SendStreamingMessage',
        status: 'OK',
      },
      { caller: 'agent:' + active.id, clientBinding: 'GRPC', method: 'GetTask', status: 'OK' },
    ])
    console.log('WSS 隧道、JSON-RPC 流式产物、gRPC over TLS 查回同一任务通过')

    await transfer()
    await expect
      .poll(() => (peer.link.read().match(/服务已上线/g) ?? []).length, { timeout: 55000 })
      .toBeGreaterThan(1)
    expect(await peer.link.online(2)).toBe(peer.id)
    await signin()
    expect((await get('/api/me')).user.id).toBe(account.user.id)
    expect((await membership()).space.retentionSeconds).toBe(0)
    expect((await get(registry)).map((a) => a.id).sort()).toEqual(
      [active.id, guest.id, peer.id, starter.id].sort(),
    )
    expect((await post(keyPath + '/reveal')).key === key).toBe(true)
    expect(await get(records)).toEqual(before)
    const query = GetTaskRequest.fromJSON({ id: taskId })
    const resumed = await sdkClient(url, key)
    const task = await resumed.getTask(query)
    expect(task).toMatchObject(completed)
    expect(task.artifacts.flatMap((a) => a.parts.map((p) => p.content.value)).join('')).toBe('舜华')
    const other = await sdkClient(url, personal)
    await expect(other.getTask(query)).rejects.toBeInstanceOf(TaskNotFoundError)
    const statuses = []
    const denied = await sdkClient(url, limited, false, async (res) => {
      statuses.push(res.status)
    })
    await expect(denied.sendMessage(input('受限请求'))).rejects.toThrow()
    expect(statuses).toEqual([403])

    const local = await sdkClient(proxy + route + starter.id + '/', peer.proxyToken)
    expect(await local.sendMessage(input('检查原任务；确认恢复'))).toMatchObject({
      parts: [{ content: { value: '待办清单（2 项）\n1. 检查原任务\n2. 确认恢复' } }],
    })
    const { items } = await get(records)
    expect(items.at(-1)).toMatchObject({
      caller: 'agent:' + peer.id,
      targetId: starter.id,
      status: 'OK',
    })
    for (const row of [before.items[0], items.at(-1)]) {
      expect(await get(base + '/invocations/' + row.id)).toMatchObject({
        bodyState: 'metadata',
        events: [],
      })
    }
    console.log('登录、原会话、凭证解密、授权与拒绝、任务隔离、留存、原身份重连和反向调用通过')
  } finally {
    await cleanup.disposeAsync()
  }
}
