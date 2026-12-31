import { expect, test } from '@playwright/test'
import { Message, SendMessageRequest, StreamResponse } from '@a2a-js/sdk'
import { ServiceParameters, withA2AExtensions } from '@a2a-js/sdk/client'
import { ContentTypeNotSupportedError, isJsonRpcError } from '@a2a-js/sdk/errors'
import { diagnostic, extension, origin, protocolAgent } from './protocol-agent.js'
import { sdkClient, gatewaySpace } from './gateway-fixture.js'

function client(url: string, token: string) {
  return sdkClient(url, token, false, async (response, body) => {
    if (response.headers.get('content-type')?.startsWith('application/json')) {
      const envelope = await response.clone().json()
      if (JSON.parse(body).params?.message?.messageId === 'echo')
        expect(response.headers.get('a2a-extensions')).toBe(extension)
      expect(envelope.id).toBe(JSON.parse(body).id)
      if (new URL(url).origin !== origin) expect(JSON.stringify(envelope)).not.toContain(diagnostic)
    }
  })
}

const parts = [
  { text: '对照' },
  { data: { nested: [false, 0, '中文'] }, mediaType: 'application/json' },
  { raw: 'AP8=', filename: '对照.bin', mediaType: 'application/octet-stream' },
]
const input = (messageId: string) =>
  SendMessageRequest.fromJSON({
    message: {
      messageId,
      role: 'ROLE_USER',
      metadata: { label: '样本' },
      extensions: messageId === 'echo' ? [extension] : [],
      parts:
        messageId === 'unsupported' ? [{ text: 'test', mediaType: 'text/unsupported' }] : parts,
    },
    configuration: { returnImmediately: false, acceptedOutputModes: ['text/plain'] },
    metadata: { sample: 7 },
  })

async function exercise(api: Awaited<ReturnType<typeof client>>) {
  const reply = await api.sendMessage(input('echo'), {
    serviceParameters: ServiceParameters.create(withA2AExtensions(extension)),
  })
  if (!('messageId' in reply)) throw new Error('期待普通消息')
  expect(reply.contextId).toBeTruthy()
  const message = Message.toJSON({ ...reply, contextId: 'context' })
  expect(message).toMatchObject({
    messageId: 'reply',
    extensions: [extension],
    role: 'ROLE_AGENT',
    parts,
    metadata: { label: '样本' },
  })

  const events = []
  let taskId: string | undefined
  let contextId: string | undefined
  for await (const frame of api.sendMessageStream(input('stream'))) {
    const payload = frame.payload
    if (!payload || payload.$case === 'message') throw new Error('期待任务事件')
    if (payload.$case === 'task') {
      expect(events).toHaveLength(0)
      taskId = payload.value.id
      contextId = payload.value.contextId
      expect(taskId).toBeTruthy()
      expect(contextId).toBeTruthy()
      payload.value.id = 'task'
    } else {
      expect(payload.value.taskId).toBe(taskId)
      payload.value.taskId = 'task'
    }
    expect(payload.value.contextId).toBe(contextId)
    payload.value.contextId = 'context'
    events.push(StreamResponse.toJSON(frame))
  }
  expect(events).toMatchObject([
    { task: { status: { state: 'TASK_STATE_WORKING' } } },
    { artifactUpdate: { artifact: { artifactId: 'output', parts: [{ text: '舜' }] } } },
    {
      artifactUpdate: {
        artifact: { artifactId: 'output', parts: [{ text: '华' }] },
        append: true,
        lastChunk: true,
      },
    },
    { statusUpdate: { status: { state: 'TASK_STATE_COMPLETED' } } },
  ])
  const failure = await api.sendMessage(input('unsupported')).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(ContentTypeNotSupportedError)
  if (!isJsonRpcError(failure)) throw new Error('期待 SDK 标准错误')
  const { reason, envelopeCode } = failure
  expect(envelopeCode).toBe(-32005)
  const fault = await api.sendMessage(input('fault')).catch((error: unknown) => error)
  if (!isJsonRpcError(fault)) throw new Error('期待 JSON-RPC 内部错误')
  const card = await api.getAgentCard()
  return {
    semantic: { message, events, reason, envelopeCode },
    extensions: card.capabilities?.extensions.map((e) => e.uri),
    fault: fault.envelopeCode,
    diagnostic: [failure.message, JSON.stringify(failure.metadata), fault.message].join(' '),
  }
}

test('官方 SDK 1.3.0 直连与网关 JSON-RPC 对照', async ({ request, baseURL }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  const { base, post, issue, dispose, space } = await gatewaySpace(request, '协议对照')
  const { rpc, token, server, received } = await protocolAgent()
  try {
    const { id } = await post(base + '/registry', {
      cardUrl: origin + '/.well-known/agent-card.json',
      upstream: { mode: 'bearer', token, url: rpc },
    })
    const key = await issue()
    const direct = await exercise(await client(origin, token))
    const first = received.splice(0)
    const proxy = await exercise(
      await client(baseURL + '/spaces/' + space + '/agents/' + id + '/', key),
    )
    expect(first.map((r) => r.method)).toEqual([
      'SendMessage',
      'SendStreamingMessage',
      'SendMessage',
      'SendMessage',
    ])
    expect(first.every((r) => r.version === '1.0')).toBe(true)
    expect(received).toEqual(first)
    expect(proxy.semantic).toEqual(direct.semantic)
    expect(direct.diagnostic).toContain(diagnostic)
    expect(proxy.diagnostic).not.toContain(diagnostic)
    expect(direct.extensions).toEqual([extension])
    expect(direct.fault).toBe(-32603)
    expect(proxy.extensions).toEqual(direct.extensions)
    expect(proxy.fault).toBe(direct.fault)
    expect(first.slice(0, 2).map((r) => r.accept)).toEqual([
      'application/json',
      'text/event-stream',
    ])
  } finally {
    server.close()
    await dispose()
  }
})

test('个人会话一次补齐连续分片，翻页或进入下一轮时按发送轮次重读', async ({ request }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  const { base, post, dispose } = await gatewaySpace(request, '会话分片')
  const gate = Promise.withResolvers<void>()
  const streamChunks = Array.from({ length: 64 }, (_, i) => '记录' + i)
  const { server, received } = await protocolAgent(undefined, () => gate.promise, {
    anonymous: true,
    streamChunks,
  })
  try {
    const { id } = await post(base + '/registry', {
      cardUrl: origin + '/.well-known/agent-card.json',
    })
    const route = base + '/agents/' + id + '/playground'
    let conversation: string | undefined
    let contextId: string | undefined
    const send = async (messageId: string) => {
      const message = { messageId, contextId, role: 'ROLE_USER', parts: [{ text: messageId }] }
      const method = messageId === 'stream' ? 'SendStreamingMessage' : 'SendMessage'
      const response = await request.post(route, {
        headers: {
          'X-Shunhua': 'web',
          'A2A-Version': '1.0',
          ...(conversation && { 'X-Shunhua-Conversation-Id': conversation }),
        },
        data: { jsonrpc: '2.0', id: messageId, method, params: { message } },
      })
      expect(response.ok()).toBe(true)
      conversation ??= response.headers()['x-shunhua-conversation-id']
      expect(response.headers()['x-shunhua-conversation-id']).toBe(conversation)
      if (method === 'SendMessage') contextId = (await response.json()).result.message.contextId
      return response.headers()['x-shunhua-invocation-id']
    }
    const ids: string[] = []
    for (let i = 0; i < 10; i++) ids.push(await send('turn-' + i))
    const detail = route + '/conversations/' + conversation
    const streaming = send('stream')
    await expect
      .poll(async () => (await (await request.get(detail)).json()).taskState)
      .toBe('TASK_STATE_WORKING')
    const snapshot = await request.get(detail)
    const { invocations, next } = await snapshot.json()
    expect(invocations).toHaveLength(10)
    expect(next).toBe(ids[1])
    const tail = invocations.at(-1)
    expect(tail.sequence).toBe(2)
    const read = async (before?: string) =>
      (
        await request.get(detail, {
          params: { after: tail.sequence, ...(before && { before }) },
          headers: { 'If-None-Match': snapshot.headers().etag },
        })
      ).json()
    expect(await read(next)).toMatchObject({ invocations: [{ id: ids[0] }], next: null })
    gate.resolve()
    expect(await streaming).toBe(tail.id)
    const delta = await read()
    expect(delta).toMatchObject({
      after: 2,
      execution: 'idle',
      taskState: 'TASK_STATE_COMPLETED',
      append: { id: tail.id, sequence: 2 + streamChunks.length + 1 },
    })
    expect(delta.append.events).toMatchObject([
      ...streamChunks.map((text) => ({
        payload: { result: { artifactUpdate: { artifact: { parts: [{ text }] } } } },
      })),
      { payload: { result: { statusUpdate: { status: { state: 'TASK_STATE_COMPLETED' } } } } },
    ])
    const last = await send('next')
    const changed = await read()
    expect(changed.next).toBe(ids[2])
    expect(changed.invocations.at(-1).id).toBe(last)
    expect(received).toHaveLength(12)
  } finally {
    gate.resolve()
    server.close()
    await dispose()
  }
})
