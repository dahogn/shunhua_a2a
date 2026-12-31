import { randomUUID } from 'node:crypto'
import { GetTaskRequest, parseSseStream, TaskState } from '@a2a-js/sdk'
import { TaskNotFoundError } from '@a2a-js/sdk/errors'
import { expect, test } from '@playwright/test'
import type { PrismaClient } from '../../apps/api/src/generated/prisma/client.js'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'
import { signupWithRetry } from './signup.js'

const headers = { 'X-Shunhua': 'web' }

test('按空间限制正文和会话标题的留存，实时收件和已知任务归属独立有效', async ({
  request,
  baseURL,
  playwright,
}) => {
  test.skip(!!process.env.WEB_URL, '只在本地测试空间核对实际存储')
  test.setTimeout(60000)
  const { space, base, post, issue, dispose } = await gatewaySpace(request, '正文留存')
  const member = await playwright.request.newContext({ baseURL })
  let gate: ReturnType<typeof Promise.withResolvers<void>> | undefined
  const { rpc, token, server, received } = await protocolAgent(5231, () => gate?.promise)
  const { Database } = await import(
    new URL('../../apps/api/dist/database.js', import.meta.url).href
  )
  const db: PrismaClient = new Database()
  try {
    const email = randomUUID() + '@example.test'
    const signup = await signupWithRetry(() =>
      member.post('/api/auth/sign-up/email', {
        headers,
        data: { email, name: '普通成员', password: randomUUID() },
      }),
    )
    expect(signup.ok()).toBe(true)
    const invite = await post(base + '/invitations', { email })
    expect(
      (await member.post(base + '/invitations/' + invite.id + '/accept', { headers })).ok(),
    ).toBe(true)
    const policy = base + '/retention'
    let revision = (await (await request.get('/api/me')).json()).memberships[0].space.accessRevision
    const change = async (retentionSeconds: number | null) => {
      const response = await request.patch(policy, {
        headers,
        data: { retentionSeconds, revision },
      })
      expect(response.ok()).toBe(true)
      revision = (await response.json()).revision
    }
    expect(
      (await member.patch(policy, { headers, data: { retentionSeconds: 0, revision } })).status(),
    ).toBe(403)
    expect(
      (await request.patch(policy, { headers, data: { retentionSeconds: -1, revision } })).status(),
    ).toBe(400)
    const { id: target } = await post(base + '/registry', {
      cardUrl: new URL('/.well-known/agent-card.json', rpc).href,
      upstream: { mode: 'bearer', token, url: rpc },
    })
    const route = base + '/agents/' + target + '/playground'
    const list = base + '/conversations'
    const { cookies } = await request.storageState()
    const cookie = cookies.map((c) => c.name + '=' + c.value).join('; ')
    const get = async (path: string) => {
      const response = await request.get(path)
      expect(response.ok(), path).toBe(true)
      return response.json()
    }
    const send = async (stream: boolean) => {
      const marker = randomUUID()
      const raw = Buffer.from(marker).toString('base64')
      const parts = [
        { text: marker },
        { raw, filename: marker + '.bin', mediaType: 'application/octet-stream' },
      ]
      const method = stream ? 'SendStreamingMessage' : 'SendMessage'
      const response = await fetch(baseURL + route, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          ...headers,
          cookie,
          'Content-Type': 'application/json',
          'A2A-Version': '1.0',
          Accept: stream ? 'text/event-stream' : 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method,
          params: { message: { messageId: stream ? 'stream' : 'echo', role: 'ROLE_USER', parts } },
        }),
      })
      expect(response.ok).toBe(true)
      const conversation = response.headers.get('x-shunhua-conversation-id')
      const id = response.headers.get('x-shunhua-invocation-id')
      expect(conversation && id).toBeTruthy()
      let taskId = ''
      if (stream) {
        const events = []
        for await (const packet of parseSseStream(response)) {
          events.push(JSON.parse(packet.data).result)
          if (gate && events.length === 1) {
            await change(0)
            gate.resolve()
          }
        }
        expect(events).toMatchObject([
          { task: { id: expect.any(String) } },
          { artifactUpdate: { artifact: { parts: [{ text: '舜' }] } } },
          { artifactUpdate: { artifact: { parts: [{ text: '华' }] } } },
          { statusUpdate: { status: { state: 'TASK_STATE_COMPLETED' } } },
        ])
        taskId = events[0].task.id
      } else expect((await response.json()).result.message.parts).toEqual(parts)
      return {
        marker,
        raw,
        taskId,
        conversation,
        record: base + '/invocations/' + id,
        history: route + '/conversations/' + conversation,
      }
    }
    type Sent = Awaited<ReturnType<typeof send>>
    const hidden = async (sent: Sent, bodyState: 'metadata' | 'expired') => {
      const { marker, raw, conversation, record, history } = sent
      const detail = await get(record)
      const personal = await get(history)
      const absent = { bodyState, status: 'OK', events: [] }
      expect(detail).toMatchObject(absent)
      expect(await get(record + '?after=1')).toMatchObject({ ...absent, moreEvents: false })
      expect(personal.invocations).toMatchObject([absent])
      const conversations = await get(list)
      expect(conversations.items).toContainEqual(
        expect.objectContaining({
          id: conversation,
          title: bodyState === 'metadata' ? '仅保留元数据' : '正文已到期',
        }),
      )
      const saved = JSON.stringify([detail, personal, conversations])
      expect(saved).not.toContain(marker)
      expect(saved).not.toContain(raw)
      for (const path of [list, route + '/conversations'])
        expect((await get(path + '?q=' + marker)).items).toEqual([])
      const edit = await request.patch(list + '/' + conversation, {
        headers,
        data: { title: marker },
      })
      expect(edit.status()).toBe(409)
    }

    // 只检查本次临时空间的行，确保后台实际清空了正文和标题。
    const where = { spaceId: space, targetId: target }
    const remaining = async () => ({
      payloads: await db.invocationEvent.count({
        where: { invocation: where, NOT: { payload: { equals: {} } } },
      }),
      titles: await db.playgroundConversation.count({ where: { ...where, title: { not: '' } } }),
    })
    const empty = { payloads: 0, titles: 0 }
    await change(null)
    const first = await send(false)
    const renamed = await request.patch(list + '/' + first.conversation, {
      headers,
      data: { title: '自定标题-' + first.marker },
    })
    expect(renamed.ok()).toBe(true)
    expect((await get(list + '?q=' + first.marker)).items).toHaveLength(1)
    await change(3)
    const second = await send(true)
    // 首次调用在收紧策略之前，第二次按限时策略写入。放宽均不能延长期限。
    await change(null)
    for (const sent of [first, second]) {
      const detail = await get(sent.record)
      expect(detail.bodyState).toBe('available')
      expect(detail.events[0].occurredAt).toBe(detail.startedAt)
      expect(Date.parse(detail.bodyExpiresAt) - Date.parse(detail.startedAt)).toBe(3000)
      expect(JSON.stringify(detail.events)).toContain(sent.raw)
      expect(JSON.stringify(await get(sent.history))).toContain(sent.marker)
    }
    expect(await remaining()).toEqual({ payloads: 7, titles: 2 })
    await expect
      .poll(async () => (await get(second.record)).bodyState, {
        intervals: [1000],
        timeout: 8000,
      })
      .toBe('expired')
    await hidden(first, 'expired')
    await hidden(second, 'expired')
    await expect.poll(remaining, { intervals: [1000], timeout: 15000 }).toEqual(empty)

    await change(0)
    expect(
      (
        await request.patch(policy, {
          headers,
          data: { retentionSeconds: null, revision: revision - 1 },
        })
      ).status(),
    ).toBe(409)
    const text = await send(false)
    const stream = await send(true)
    await hidden(text, 'metadata')
    const endpoint = baseURL + '/spaces/' + space + '/agents/' + target + '/'
    const owner = await sdkClient(endpoint, await issue())
    expect((await member.post(base + '/me/key', { headers })).ok()).toBe(true)
    const otherKey = (await (await member.post(base + '/me/key/reveal', { headers })).json()).key
    const other = await sdkClient(endpoint, otherKey)
    for (const sent of [second, stream]) {
      const id = sent.taskId
      const lookup = GetTaskRequest.fromJSON({ id })
      await expect(other.getTask(lookup)).rejects.toBeInstanceOf(TaskNotFoundError)
      await expect(owner.getTask(lookup)).resolves.toMatchObject({
        id,
        status: { state: TaskState.TASK_STATE_COMPLETED },
      })
      const related = await get(
        base + '/invocations?order=asc&relatedTo=' + sent.record.split('/').at(-1),
      )
      expect(related).toMatchObject({
        total: 2,
        items: [
          { method: 'SendStreamingMessage', sameTask: true },
          { method: 'GetTask', sameTask: true },
        ],
      })
      for (const secret of [id, sent.marker, sent.raw, sent.conversation])
        expect(JSON.stringify(related)).not.toContain(secret)
    }
    expect(received.map((call) => call.method)).toEqual([
      'SendMessage',
      'SendStreamingMessage',
      'SendMessage',
      'SendStreamingMessage',
      'GetTask',
      'GetTask',
    ])
    expect(await remaining()).toEqual(empty)
    await change(null)
    await hidden(stream, 'metadata')
    // 已收到首帧时收紧策略。上游继续发送两个分片和终态，迟到帧必须直接写成空正文。
    gate = Promise.withResolvers<void>()
    const delayed = await send(true)
    await hidden(delayed, 'expired')
    const frames = await db.invocationEvent.findMany({
      where: {
        invocation: { ...where, conversationId: delayed.conversation },
        sequence: { gt: 2 },
      },
      select: { payload: true },
    })
    expect(frames).toEqual(Array(3).fill({ payload: {} }))
    expect(received.length).toBe(7)
  } finally {
    gate?.resolve()
    server.close()
    server.closeAllConnections()
    await db.$disconnect()
    await member.dispose()
    await dispose()
  }
})
