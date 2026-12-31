import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { Part, parseSseStream } from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import type { Identity } from '../../lab/collaboration.ts'
import { roles } from '../../lab/roles.ts'
import type { CanvasUpdate, InvocationPage } from '../../packages/contracts/src/index.js'
import { gatewaySpace } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'
import { testServer } from './test-server.js'

const chain = [roles.report, roles.review, roles.data]
const urls = chain.map((_, i) => 'http://127.0.0.1:' + (5244 + i))
const samples = [
  { text: '1 3 5', mean: 3, cut: undefined },
  { text: '10 20 30', mean: 20, cut: undefined },
  { text: '2 4 6', mean: 4, cut: 'traceparent' },
  { text: '4 8 12', mean: 8, cut: 'link' },
] as const

test('Lab 多级委托在并发和单个关联头中断时逐跳核对实收、会话及画布', async ({ playwright }) => {
  test.skip(!!process.env.WEB_URL, '仅本地运行隔离网关和三个 SDK 服务')
  test.skip(
    !existsSync(new URL('../../lab/node_modules/simple-statistics', import.meta.url)),
    '需要先执行 npm ci --prefix lab 安装科研服务依赖',
  )
  test.setTimeout(45000)
  const { collaborators, content, fromRequest, trace } = await import('../../lab/collaboration.ts')
  const { stats } = await import('../../lab/research.ts')
  const gateway = await testServer(playwright, {
    PORT: '3494',
    GRPC_PORT: '5494',
    TRUSTED_AGENT_CARD_URLS: urls.map((url) => url + '/.well-known/agent-card.json').join(','),
    TRUSTED_AGENT_RPC_URLS: urls.map((url) => url + '/rpc').join(','),
  })
  const { baseURL, request } = gateway
  const agents: Awaited<ReturnType<typeof protocolAgent>>[] = []
  const team: Identity[] = []
  const peers: string[] = []
  const observed: { text: string; step: number; traceId: string; spanId: string }[] = []
  const ready = Promise.withResolvers<void>()
  let dispose: (() => Promise<void>) | undefined
  try {
    const scope = await gatewaySpace(request, '科研追踪对照')
    dispose = scope.dispose
    const { base, space, post, issue } = scope
    // 固定各角色的决策和输入。发现、委托、计算与网关传输均使用实际实现。
    for (const [step, role] of chain.entries()) {
      const agent = await protocolAgent(5244 + step, undefined, {
        name: role.name,
        async reply(message, headers) {
          const text = content(message.parts)
          const origin = fromRequest(message.messageId, headers)
          const [, traceId, spanId] = (origin.traceparent ?? '').split('-')
          observed.push({ text, step, traceId, spanId })
          if (step === 2)
            return [Part.fromJSON({ text: String(stats(text.split(' ').map(Number)).mean) })]
          if (step === 1) {
            const { cut } = samples.find((s) => s.text === text)!
            if (cut) delete origin[cut]
            else {
              // 两个入口必须同时进入中间层，防止只在串行场景中通过。
              if (observed.filter((item) => item.step === 1).length === 2) ready.resolve()
              await ready.promise
            }
          }
          const self = team[step]
          const lab = collaborators(
            self,
            trace(self.id, text, message.metadata?.researchLab),
            AbortSignal.timeout(12000),
            new Map(),
            () => {},
            origin,
            baseURL,
          )
          const answer = await lab.consult(peers[step + 1], text)
          if (typeof answer === 'string') throw new Error('委托未交付')
          return [Part.fromJSON({ text: answer.output })]
        },
      })
      agents.push(agent)
      const { token, rpc } = agent
      const { id } = await post(base + '/registry', {
        client: true,
        cardUrl: urls[step] + '/.well-known/agent-card.json',
        upstream: { mode: 'bearer', token, url: rpc },
      })
      peers.push(id)
      team.push({ id, space, peers, token, key: await issue(base + '/registry/' + id + '/key') })
    }
    const send = async (sample: (typeof samples)[number]) => {
      const traceId = randomUUID().replaceAll('-', '')
      const result = await request.post(base + '/agents/' + peers[0] + '/playground', {
        headers: {
          'X-Shunhua': 'web',
          'A2A-Version': '1.0',
          traceparent: '00-' + traceId + '-00f067aa0ba902b7-01',
        },
        data: {
          jsonrpc: '2.0',
          id: randomUUID(),
          method: 'SendMessage',
          params: {
            message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: sample.text }] },
          },
        },
      })
      expect((await result.json()).result?.message.parts).toEqual([{ text: String(sample.mean) }])
      const conversation = result.headers()['x-shunhua-conversation-id']
      expect(conversation).toBeTruthy()
      return { ...sample, traceId, conversation }
    }
    const runs = await Promise.all(samples.slice(0, 2).map(send))
    for (const sample of samples.slice(2)) runs.push(await send(sample))
    expect(new Set(runs.map((r) => r.conversation)).size).toBe(runs.length)
    for (const agent of agents) expect(agent.received).toHaveLength(runs.length)

    const { items, total }: InvocationPage = await (
      await request.get(base + '/invocations?pageSize=20')
    ).json()
    expect(total).toBe(runs.length * chain.length)
    expect(new Set(items.map((r) => r.spanId)).size).toBe(total)
    const { cookies } = await request.storageState()
    const cookie = cookies.map((c) => c.name + '=' + c.value).join('; ')
    const stream = parseSseStream(
      await fetch(baseURL + base + '/canvas?from=' + new Date(0).toISOString(), {
        headers: { cookie },
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      }),
    )
    const packet = await stream.next()
    await stream.return()
    const snapshot: CanvasUpdate = JSON.parse(packet.value!.data)
    expect(snapshot.snapshot).toBe(true)
    expect(snapshot.calls).toHaveLength(total)
    const user = (await (await request.get('/api/me')).json()).user.id
    for (const run of runs) {
      const hops = observed.filter((r) => r.text === run.text)
      expect(hops.map((r) => r.step)).toEqual([0, 1, 2])
      const rows = hops.map((hop) => items.find((row) => row.spanId === hop.spanId)!)
      for (const [step, row] of rows.entries()) {
        const interrupted = step === 2 && run.cut === 'traceparent'
        const detached = step === 2 && run.cut === 'link'
        const edge = {
          targetId: peers[step],
          caller: step === 0 ? 'user:' + user : 'agent:' + peers[step - 1],
          method: step === 0 ? 'SendMessage' : 'SendStreamingMessage',
          parentInvocationId: step === 0 || detached ? null : rows[step - 1].id,
          status: 'OK',
          taskState: null,
        }
        expect(row).toMatchObject({
          ...edge,
          traceId: hops[step].traceId,
          parentSpanId: interrupted ? null : step ? hops[step - 1].spanId : '00f067aa0ba902b7',
        })
        if (interrupted) expect(row.traceId).not.toBe(run.traceId)
        else expect(row.traceId).toBe(run.traceId)
        const call = snapshot.calls.find((c) => c.id === row.id)!
        expect(call).toMatchObject({ ...edge, sequence: 2 })
        expect(call.conversationId === (detached ? null : run.conversation)).toBe(true)
      }
    }
    // 用真实的个人会话响应核对 Lab 的流式入口，不触发模型。
    const { liveResult } = await import('../../lab/live-result.ts')
    const id = randomUUID()
    const response = await fetch(baseURL + base + '/agents/' + peers[0] + '/playground', {
      method: 'POST',
      headers: {
        cookie,
        'X-Shunhua': 'web',
        'A2A-Version': '1.0',
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'SendStreamingMessage',
        params: {
          message: { messageId: 'stream', role: 'ROLE_USER', parts: [{ text: '流式入口' }] },
        },
      }),
    })
    const key = response.headers.get('X-Shunhua-Invocation-Id')
    expect(key).toBeTruthy()
    const announced: string[] = []
    const result = await liveResult(response, id, {
      checkPublic: (frame) => expect(JSON.stringify(frame)).not.toContain('shl_'),
      onTask: (taskId) => announced.push(taskId),
    })
    expect(result).toMatchObject({ state: 'TASK_STATE_COMPLETED', output: '舜华' })
    expect(announced).toEqual([result.taskId])
    const detail = await (await request.get(base + '/invocations/' + key)).json()
    expect(detail.status).toBe('OK')
    expect(detail.events[1].payload.result.task.id).toBe(result.taskId)
  } finally {
    ready.resolve()
    for (const { server } of agents) {
      server.close()
      server.closeAllConnections()
    }
    try {
      await dispose?.()
    } finally {
      await gateway.close()
    }
  }
})
