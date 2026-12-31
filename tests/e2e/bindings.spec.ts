import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import * as grpc from '@grpc/grpc-js'
import { A2AService, type grpcService } from '@a2a-js/sdk/server/grpc'
import { buildGrpcErrorMetadata, fromGrpcError, grpcStatusFor } from '@a2a-js/sdk/errors/grpc'
import {
  ContentTypeNotSupportedError,
  ExtensionSupportRequiredError,
  fromRestErrorBody,
  toJsonRpcError,
  toRestErrorBody,
} from '@a2a-js/sdk/errors'
import {
  Task,
  StreamResponse,
  SendMessageRequest,
  GetTaskRequest,
  SendMessageResponse,
  ListTasksResponse,
} from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import { signupWithRetry } from './signup.js'

test('REST 和 gRPC 与 JSON-RPC 互通，跨协议协商扩展、复用任务归属并隔离上游凭证', async ({
  request,
}) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  const origin = 'http://127.0.0.1:5199'
  const token = randomUUID()
  const tenant = 'team'
  const extension = 'https://example.org/echo/v1'
  const diagnostic = 'private-upstream.invalid'
  const unsupported = new ContentTypeNotSupportedError({
    message: diagnostic,
    metadata: { host: diagnostic },
  })
  const task = {
    id: randomUUID(),
    contextId: randomUUID(),
    status: { state: 'TASK_STATE_WORKING' },
  }
  const other = { ...task, id: randomUUID() }
  const endpoint = {
    url: origin + '/rest',
    protocolVersion: '1.0',
    protocolBinding: 'HTTP+JSON',
    tenant,
  }
  const card = {
    name: '多协议服务',
    version: '1',
    description: '测试',
    supportedInterfaces: [endpoint],
    capabilities: { streaming: true, extensions: [{ uri: extension, required: true }] },
    defaultInputModes: ['text/plain', 'application/json', 'application/octet-stream'],
    defaultOutputModes: ['text/plain', 'application/json', 'application/octet-stream'],
    skills: [],
  }
  let leaked = false
  let echo = false
  let listedPages = 0
  const received: unknown[] = []
  function receive(input: unknown) {
    received.push(input)
    const { message, metadata } = input as {
      message: { parts: { mediaType?: string }[] }
      metadata?: object
    }
    if (message?.parts?.[0]?.mediaType === 'text/unsupported') return
    if (echo) return { task: { ...task, metadata: { token } } }
    return { task: { ...task, history: [message], metadata } }
  }
  const upstream = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/card') return res.end(JSON.stringify(card))
    if (req.method === 'OPTIONS') return res.end()
    if (
      req.headers.authorization !== 'Bearer ' + token ||
      req.headersDistinct.authorization?.length !== 1 ||
      req.headers.cookie ||
      req.headers['a2a-version'] !== '1.0'
    )
      leaked = true
    if (req.url === '/rest/team/message:send') {
      const result = receive(await json(req))
      if (!result) return res.writeHead(400).end(JSON.stringify(toRestErrorBody(unsupported, 400)))
      if (req.headers['a2a-extensions'] === extension) res.setHeader('A2A-Extensions', extension)
      return res.end(JSON.stringify(result))
    }
    if (req.url === '/rest/team/tasks/' + task.id + ':subscribe') {
      res.setHeader('Content-Type', 'text/event-stream')
      return res.end('data: ' + JSON.stringify({ task }) + '\n\n')
    }
    if (req.url === '/rest/team/tasks/' + task.id + '?historyLength=0')
      return res.end(JSON.stringify(task))
    if (req.url?.startsWith('/rest/team/tasks?') && req.url.includes('includeArtifacts=false')) {
      listedPages++
      // 本身份唯一的任务已在首屏，余下的共享任务不应触发下一次请求。
      return res.end(JSON.stringify({ tasks: [task, other], nextPageToken: 'more' }))
    }
    res.writeHead(404).end()
  }).listen(5199, '127.0.0.1')
  await once(upstream, 'listening')
  const server = new grpc.Server()
  function check(call: grpc.ServerUnaryCall<{ tenant: string }, unknown>) {
    if (
      call.metadata.get('authorization')[0] !== 'Bearer ' + token ||
      call.metadata.get('authorization').length !== 1 ||
      call.metadata.get('cookie').length > 0 ||
      call.metadata.get('a2a-version')[0] !== '1.0' ||
      call.request.tenant !== tenant
    )
      leaked = true
  }
  server.addService(A2AService, {
    sendMessage(call, done) {
      check(call)
      const result = receive(SendMessageRequest.toJSON({ ...call.request, tenant: '' }))
      if (!result)
        return done({
          code: grpcStatusFor(unsupported),
          metadata: buildGrpcErrorMetadata(grpc.Metadata, unsupported),
          details: diagnostic,
        })
      if (call.metadata.get('a2a-extensions')[0] === extension) {
        const metadata = new grpc.Metadata()
        metadata.set('a2a-extensions', extension)
        call.sendMetadata(metadata)
      }
      done(null, SendMessageResponse.fromJSON(result))
    },
    sendStreamingMessage(call) {
      check(call)
      call.write(StreamResponse.fromJSON({ task }))
      call.end()
    },
    listTasks(call, done) {
      check(call)
      listedPages++
      done(null, ListTasksResponse.fromJSON({ tasks: [other, task], nextPageToken: 'more' }))
    },
    cancelTask(call, done) {
      check(call)
      done(null, Task.fromJSON({ ...task, status: { state: 'TASK_STATE_CANCELED' } }))
    },
  } satisfies Partial<ReturnType<typeof grpcService>>)
  await new Promise<void>((resolve, reject) =>
    server.bindAsync('127.0.0.1:5200', grpc.ServerCredentials.createInsecure(), (err) =>
      err ? reject(err) : resolve(),
    ),
  )
  const name = '多协议测试'
  let base = ''
  let client: grpc.Client | undefined
  const headers = { 'X-Shunhua': 'web' }
  const post = (url: string, data: object = {}) => request.post(url, { headers, data })
  try {
    const user = {
      name: '协议测试',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    }
    expect((await signupWithRetry(() => post('/api/auth/sign-up/email', user))).ok()).toBe(true)
    const { id: space } = await (await post('/api/spaces', { name })).json()
    expect(space).toBeTruthy()
    base = '/api/spaces/' + space
    const config = () => ({ mode: 'bearer', token, url: new URL(endpoint.url).href })
    const { id } = await (
      await post(base + '/registry', { cardUrl: origin + '/card', upstream: config() })
    ).json()
    expect(id).toBeTruthy()
    const path = base + '/registry/' + id
    await post(base + '/me/key')
    const { key } = await (await post(base + '/me/key/reveal')).json()
    const identity = { Authorization: 'Bearer ' + key, 'A2A-Version': '1.0' }
    const auth = { ...identity, 'A2A-Extensions': extension }
    const rpc = '/spaces/' + space + '/agents/' + id + '/'
    const proxy = await (
      await request.get(rpc + '.well-known/agent-card.json', { headers: auth })
    ).json()
    const [, rest, binary] = proxy.supportedInterfaces
    expect(proxy.capabilities.extensions).toMatchObject(card.capabilities.extensions)
    const message = {
      message: {
        messageId: randomUUID(),
        role: 'ROLE_USER',
        parts: [
          { text: '你好' },
          { data: { values: [false, 0, '甲'] }, mediaType: 'application/json' },
          {
            raw: 'AP8=',
            filename: '样本.bin',
            mediaType: 'application/octet-stream',
            metadata: { size: 2 },
          },
        ],
        extensions: [extension],
        metadata: { [extension]: { mode: 'echo' } },
      },
      metadata: { sample: 7 },
    }
    const expected = { task: { ...task, history: [message.message], metadata: message.metadata } }
    const invalid = {
      message: {
        ...message.message,
        messageId: randomUUID(),
        parts: [{ text: 'x', mediaType: 'text/unsupported' }],
      },
    }
    const send = () =>
      request.post(rpc, {
        headers: auth,
        data: { jsonrpc: '2.0', id: 1, method: 'SendMessage', params: message },
      })
    expect(await (await send()).json()).toMatchObject({ result: { task } })
    const get = (url: string) => request.get(rest.url + url, { headers: auth })
    expect(await (await get('/tasks?includeArtifacts=false')).json()).toMatchObject({
      tasks: [task],
      totalSize: 1,
    })
    expect(listedPages).toBe(1)
    expect(await (await get('/tasks/' + other.id)).json()).toMatchObject({
      error: { code: 404, details: [{ reason: 'TASK_NOT_FOUND' }] },
    })

    const Client = grpc.makeGenericClientConstructor(A2AService, 'A2AService')
    const conn = new Client(new URL(binary.url).host, grpc.credentials.createInsecure())
    client = conn
    const credentials = new grpc.Metadata()
    credentials.set('authorization', auth.Authorization)
    credentials.set('a2a-version', '1.0')
    credentials.set('cookie', 'must-not-leak')
    const meta = credentials.clone()
    meta.set('a2a-extensions', extension)
    const grpcSend = (input: object, metadata = meta) =>
      new Promise<{ active: grpc.MetadataValue[]; body: unknown }>((resolve, reject) => {
        let active: grpc.MetadataValue[] = []
        conn
          .sendMessage(
            SendMessageRequest.fromJSON({ ...input, tenant: binary.tenant }),
            metadata,
            (err: grpc.ServiceError | null, value: SendMessageResponse) =>
              err
                ? reject(fromGrpcError(err, 'SendMessage'))
                : resolve({ active, body: SendMessageResponse.toJSON(value) }),
          )
          .once('metadata', (headers: grpc.Metadata) => {
            active = headers.get('a2a-extensions')
          })
      })
    // 消息里列出的扩展不能代替服务参数中的主动声明。
    const required = await grpcSend(message, credentials).catch((err: unknown) => err)
    expect(required).toBeInstanceOf(ExtensionSupportRequiredError)
    expect(required).toMatchObject({ status: grpc.status.FAILED_PRECONDITION })
    expect(toJsonRpcError(required).code).toBe(-32008)
    expect(received).toEqual([message])
    await expect(grpcSend(message)).resolves.toEqual({ active: [extension], body: expected })
    const failed = await grpcSend(invalid).catch((err: unknown) => err)
    expect(failed).toBeInstanceOf(ContentTypeNotSupportedError)
    expect(failed).toMatchObject({ status: grpc.status.INVALID_ARGUMENT })
    expect(JSON.stringify(toJsonRpcError(failed))).not.toContain(diagnostic)
    expect(received.splice(0)).toEqual([message, message, invalid])
    const lookup = (id: string, metadata = meta) =>
      new Promise<Task>((resolve, reject) =>
        conn.getTask(
          GetTaskRequest.fromJSON({ tenant: binary.tenant, id, historyLength: 0 }),
          metadata,
          (err: grpc.ServiceError | null, value: Task) => (err ? reject(err) : resolve(value)),
        ),
      )
    await expect(lookup(task.id, new grpc.Metadata())).rejects.toMatchObject({
      code: grpc.status.UNAUTHENTICATED,
    })
    await expect(lookup(task.id)).resolves.toMatchObject({ id: task.id })
    const missing = await lookup(other.id).catch((err) => fromGrpcError(err))
    expect(missing).toMatchObject({ reason: 'TASK_NOT_FOUND' })
    const events = []
    for await (const frame of conn.subscribeToTask({ tenant: binary.tenant, id: task.id }, meta))
      events.push(StreamResponse.toJSON(frame))
    expect(events).toEqual([{ task }])
    endpoint.url = 'http://127.0.0.1:5200/'
    endpoint.protocolBinding = 'GRPC'
    expect((await post(path + '/sync', { upstream: config() })).ok()).toBe(true)
    const restSend = (data: object, headers = identity) =>
      request.post(rest.url + '/message:send', { headers, data })
    const omitted = await restSend(message)
    expect(omitted.status()).toBe(400)
    const missingExtension = fromRestErrorBody((await omitted.json()).error, {
      statusCode: omitted.status(),
    })
    expect(missingExtension).toBeInstanceOf(ExtensionSupportRequiredError)
    expect(toJsonRpcError(missingExtension).code).toBe(-32008)
    expect(received).toHaveLength(0)
    const accepted = await restSend(message, auth)
    expect(accepted.headers()['a2a-extensions']).toBe(extension)
    expect(await accepted.json()).toEqual(expected)
    const rejected = await restSend(invalid, auth)
    expect(rejected.status()).toBe(400)
    expect(await rejected.text()).not.toContain(diagnostic)
    expect(
      fromRestErrorBody((await rejected.json()).error, { statusCode: rejected.status() }),
    ).toBeInstanceOf(ContentTypeNotSupportedError)
    expect(await (await send()).json()).toMatchObject({ result: { task } })
    expect(await (await get('/tasks')).json()).toMatchObject({ tasks: [task], totalSize: 1 })
    expect(listedPages).toBe(2)
    const stream = await request.post(rest.url + '/message:stream', {
      headers: auth,
      data: message,
    })
    expect(await stream.text()).toContain(task.id)
    expect(await stream.text()).not.toContain('jsonrpc')
    await expect(grpcSend(message)).resolves.toEqual({ active: [extension], body: expected })
    const cancel = await request.post(rest.url + '/tasks/' + task.id + ':cancel', {
      headers: auth,
    })
    expect(await cancel.json()).toMatchObject({ status: { state: 'TASK_STATE_CANCELED' } })
    echo = true
    const reflected = await send()
    expect((await reflected.text()).includes(token)).toBe(false)
    expect(await reflected.json()).toMatchObject({ error: { code: -32006 } })
    expect(received).toEqual([message, invalid, message, message, message])
    const records = await (await request.get(base + '/invocations')).json()
    expect(records.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          clientBinding: 'GRPC',
          upstreamBinding: 'HTTP+JSON',
          method: 'SubscribeToTask',
          status: 'OK',
        }),
        expect.objectContaining({
          clientBinding: 'HTTP+JSON',
          upstreamBinding: 'GRPC',
          method: 'SendStreamingMessage',
          status: 'OK',
        }),
      ]),
    )
    expect(leaked).toBe(false)
    const revoke = await request.delete(base + '/me/key', { headers })
    expect(revoke.ok()).toBe(true)
    expect((await get('/tasks')).status()).toBe(401)
    await expect(lookup(task.id)).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED })
  } finally {
    client?.close()
    upstream.close()
    server.forceShutdown()
    if (base) expect((await request.delete(base, { headers, data: { name } })).ok()).toBe(true)
  }
})
