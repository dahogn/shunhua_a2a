import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes, randomUUID } from 'node:crypto'
import * as grpc from '@grpc/grpc-js'
import { ListTasksRequest, type ListTasksResponse } from '@a2a-js/sdk'
import { A2AService } from '@a2a-js/sdk/server/grpc'
import { parseArgs } from 'node:util'
import { login } from './platform.ts'
import { liveResult } from './live-result.ts'
import { folder, roles, names, type Role } from './roles.ts'
import type { Identity } from './collaboration.ts'
import { scenarios, type ScenarioName } from './scenarios.ts'
import {
  audit,
  metrics,
  sends,
  verifyDeliverables,
  verifySources,
  type CanvasCall,
  type RecordDetail,
} from './acceptance.ts'

const { values: options } = parseArgs({
  options: {
    dev: { type: 'boolean' },
    live: { type: 'boolean' },
    scenarios: { type: 'boolean' },
    scenario: { type: 'string' },
    verify: { type: 'string' },
    resume: { type: 'string' },
    input: { type: 'string' },
  },
})
if (options.scenarios) {
  for (const [name, { role, text }] of Object.entries(scenarios))
    console.log(name, '·', roles[role].name, '\n' + text + '\n')
  process.exit(0)
}
if (options.verify !== undefined) assert(/^[\w-]{1,128}$/.test(options.verify), '请提供入口调用 ID')
if (options.scenario !== undefined)
  assert(
    (options.live || options.verify) && Object.hasOwn(scenarios, options.scenario),
    '请使用 --scenarios 查看可用场景',
  )
if (options.resume !== undefined)
  assert(
    options.live && !options.verify && /^[a-f0-9-]{36}$/.test(options.resume),
    '--resume 仅用于续接等待输入的真实任务',
  )
if (options.input !== undefined)
  assert(options.resume && options.input.trim(), '补充输入需指定续接任务')
const origin = options.dev ? 'http://127.0.0.1:5173' : 'http://127.0.0.1:8080'
const api = await login(origin)
const identity = (role: Role): Identity =>
  JSON.parse(readFileSync(folder + '/' + role + '/config', 'utf8'))
const { space } = identity('report')
const base = '/spaces/' + space + '/agents'
const agents = names.map(identity)
const secrets = agents.flatMap((a) => [a.key, a.token])
assert.equal(new Set(agents.map((a) => a.key)).size, names.length)
assert.equal(new Set(agents.map((a) => a.id)).size, names.length)
function checkPublic(value: unknown) {
  const data = JSON.stringify(value)
  assert(
    !/shu_(agent|user)_|shl_[\w+/]{40}|sk-[A-Za-z0-9]{15}|better-auth\.session_token/i.test(data),
    '发现凭证信息',
  )
  for (const secret of secrets) assert(!data.includes(secret), '发现集群凭证')
}
for (const agent of agents) {
  assert.equal(agent.space, space)
  assert.deepEqual(new Set(agent.peers), new Set(agents.map((a) => a.id)), '请同步科研集群身份')
}
// 真实任务与已有任务复核只观察该任务，协议探测由 lab:check 单独执行。
for (const role of options.verify || options.live ? [] : names) {
  const agent = identity(role)
  const headers = {
    Authorization: 'Bearer ' + agent.key,
    'A2A-Version': '1.0',
    'Content-Type': 'application/json',
  }
  const spaces = await fetch(origin + '/spaces', { headers, redirect: 'error' })
  assert.equal(spaces.status, 200)
  assert.deepEqual(
    (await spaces.json()).map((s: { id: string }) => s.id),
    [space],
  )
  const list = await fetch(origin + base, { headers, redirect: 'error' })
  assert.equal(list.status, 200)
  const entries: { id: string; name: string }[] = await list.json()
  checkPublic(entries)
  assert(
    names.every((n) => entries.some((e) => e.name === roles[n].name && e.id === identity(n).id)),
  )
  const path = origin + base + '/' + agent.id + '/'
  const card = await (
    await fetch(path + '.well-known/agent-card.json', { headers, redirect: 'error' })
  ).json()
  assert.equal(card.supportedInterfaces[0].url, path)
  checkPublic(card)
  assert(!JSON.stringify(card).includes('http://lab-'), '网关卡片包含内部地址')
  const res = await fetch(path, {
    method: 'POST',
    headers,
    redirect: 'error',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'ListTasks',
      params: { pageSize: 1, historyLength: 0 },
    }),
  })
  assert.equal(res.status, 200)
  const reply = await res.json()
  checkPublic(reply)
  assert(Array.isArray(reply.result?.tasks), role + ' RPC 不可用')
  if (role === 'report') {
    const [, rest, binary] = card.supportedInterfaces
    assert.equal(rest.protocolBinding, 'HTTP+JSON')
    assert.equal(rest.url, path + 'rest')
    const list = await fetch(rest.url + '/tasks?pageSize=1&historyLength=0', {
      headers,
      redirect: 'error',
    })
    assert.equal(list.status, 200)
    const data = await list.json()
    checkPublic(data)
    assert(Array.isArray(data.tasks))
    assert.equal(binary.protocolBinding, 'GRPC')
    assert.equal(binary.tenant, space + '.' + agent.id)
    const address = new URL(binary.url)
    assert.equal(address.hostname, '127.0.0.1')
    assert.equal(address.protocol, 'http:')
    assert.equal(address.port, options.dev ? (process.env.GRPC_PORT ?? '50051') : '50052')
    const Client = grpc.makeGenericClientConstructor(A2AService, 'A2AService')
    // 这里只访问上面校验过的本机回环端口。环境代理不应接收集群的明文凭证。
    const client = new Client(address.host, grpc.credentials.createInsecure(), {
      'grpc.enable_http_proxy': 0,
      'grpc.enable_retries': 0,
    })
    try {
      await new Promise<void>((resolve, reject) => {
        client.waitForReady(Date.now() + 10000, (error) =>
          error ? reject(new Error('gRPC 网关通道未就绪')) : resolve(),
        )
      })
      const metadata = new grpc.Metadata({ waitForReady: true })
      metadata.set('authorization', headers.Authorization)
      metadata.set('a2a-version', '1.0')
      const traceId = randomBytes(16).toString('hex')
      metadata.set('traceparent', `00-${traceId}-${randomBytes(8).toString('hex')}-01`)
      const params = ListTasksRequest.fromJSON({
        tenant: binary.tenant,
        pageSize: 1,
        historyLength: 0,
      })
      const page = await new Promise<ListTasksResponse>((resolve, reject) => {
        let receivedMetadata = false
        const call = client.listTasks(
          params,
          metadata,
          { deadline: Date.now() + 8000 },
          (error: grpc.ServiceError | null, result: ListTasksResponse) => {
            if (!error) return resolve(result)
            // 仅输出本机生成的关联标识和收件阶段。远端错误详情与元数据可能含敏感内容。
            const stage = receivedMetadata ? '已收到初始元数据' : '未收到初始元数据'
            reject(
              new Error(`gRPC ListTasks 失败，状态码 ${error.code}，${stage}，Trace ID ${traceId}`),
            )
          },
        )
        call.once('metadata', () => {
          receivedMetadata = true
        })
      })
      checkPublic(page)
      assert(Array.isArray(page.tasks))
      console.log('REST 和 gRPC 经网关访问科研服务的任务列表通过，gRPC Trace ID', traceId)
    } finally {
      client.close()
    }
  }
  const direct = await fetch('http://127.0.0.1:' + roles[role].port + '/rpc', {
    method: 'POST',
    redirect: 'error',
  })
  assert.equal(direct.status, 401)
  console.log(roles[role].name + ' · Catalog、网关卡片、任务列表、上游鉴权通过')
}

const scope = 'spaces/' + space
const id = (role: Role) => identity(role).id
async function canvas(from: string): Promise<CanvasCall[]> {
  const response = await api(scope + '/canvas?' + new URLSearchParams({ from }))
  checkPublic(response)
  assert(response.snapshot, '未收到画布快照')
  return response.calls
}
async function detail(key: string): Promise<RecordDetail> {
  const row = await api(scope + '/invocations/' + key)
  checkPublic(row)
  assert(row.spaceId === space && row.id === key)
  return row
}

async function run(scenario: ScenarioName, caller: string) {
  const target = id(scenarios[scenario].role)
  const playground = base.slice(1) + '/' + target + '/playground'
  let previous: { taskId: string; contextId: string } | undefined
  let conversationId: string | undefined
  if (options.resume) {
    const taskId = options.resume
    const { result } = await api(playground, {
      jsonrpc: '2.0',
      id: randomUUID(),
      method: 'GetTask',
      params: { id: taskId },
    })
    assert(
      result?.id === taskId &&
        result.status.state === 'TASK_STATE_INPUT_REQUIRED' &&
        result.contextId,
      '只可续接当前用户等待补充的任务',
    )
    const calls = await canvas(new Date(0).toISOString())
    const last = calls.findLast(
      (row) =>
        sends(row) && row.taskId === taskId && row.targetId === target && row.caller === caller,
    )
    assert(last?.conversationId, '找不到原任务的个人会话')
    conversationId = last.conversationId
    previous = { taskId, contextId: result.contextId }
  }
  const text = options.input ?? scenarios[scenario].text
  const messageId = randomUUID()
  const rpcId = randomUUID()
  const response: Response = await api(
    playground,
    {
      jsonrpc: '2.0',
      id: rpcId,
      method: 'SendStreamingMessage',
      params: { message: { role: 'ROLE_USER', messageId, ...previous, parts: [{ text }] } },
    },
    'POST',
    { stream: true, conversationId },
  ).catch(() => {
    throw new Error('入口连接失败，结果未知。请核对原调用，勿直接重发')
  })
  const key = response.headers.get('X-Shunhua-Invocation-Id')
  if (key) {
    try {
      assert(/^[\w-]{1,128}$/.test(key), '入口调用 ID 无效，勿直接重发')
      checkPublic(key)
    } catch (error) {
      await response.body?.cancel().catch(() => {})
      throw error
    }
    console.log(
      '入口调用已登记，可单独复核 · node lab/check.ts --verify',
      key,
      '--scenario',
      scenario,
      options.dev ? '--dev' : '',
    )
  }
  const result = await liveResult(response, rpcId, {
    previous,
    checkPublic,
    onTask(taskId) {
      if (/^[0-9a-f-]{36}$/.test(taskId)) console.log('入口任务', taskId)
    },
  })
  assert(key, '未取得入口调用 ID，请检查调用记录，勿直接重发')
  return { key, messageId, text, ...result }
}

if (options.live || options.verify) {
  const caller = 'user:' + (await api('me')).user.id
  const chosen = options.scenario as ScenarioName | undefined
  const sent = options.verify ? undefined : await run(chosen ?? 'report', caller)
  const entry = await detail(options.verify ?? sent!.key)
  assert(entry.caller === caller, '需要当前用户的入口调用')
  if (entry.status === 'RUNNING') throw new Error('任务仍在执行，请稍后使用 --verify 复核原调用')
  const snapshot = await canvas(entry.startedAt)
  const { records, tasks, unknown, interrupted } = await audit(entry, snapshot, detail)
  const [root] = tasks
  if (sent)
    assert(
      entry.method === 'SendStreamingMessage' &&
        root.messageId === sent.messageId &&
        root.text === sent.text &&
        root.taskId === sent.taskId &&
        entry.taskState === sent.state &&
        root.output === sent.output,
      '入口消息、任务状态或成果与网关记录不符',
    )
  for (const { row, taskId, depth } of records)
    console.log(
      '  '.repeat(depth) + row.callerName + ' → ' + row.targetName,
      row.method,
      row.status,
      row.taskState ?? '',
      '· 任务',
      taskId ?? '未知',
      '· 记录',
      row.id,
    )
  const { depth, branches, repeats } = metrics(tasks)
  console.log(
    `已核对同会话画布和记录 · ${tasks.length} 次业务调用，${records.length - tasks.length} 次其他操作 · 已完成委托最深 ${depth} 跳，最多 ${branches} 位直接协作者，重复咨询 ${repeats} 次`,
  )
  console.log('逐跳追踪连续', records.length - 1 - interrupted.length, '/', records.length - 1)
  if (interrupted.length) console.warn('追踪中断的下游记录', interrupted.join(', '))
  if (unknown) console.warn(unknown, '条委托回执缺少网关证据，结果未知')
  if (entry.taskState === 'TASK_STATE_INPUT_REQUIRED')
    console.log('等待补充材料 · 任务', root.taskId)
  assert(entry.status === 'OK' && entry.taskState === 'TASK_STATE_COMPLETED', '入口任务未完成')
  assert(root.taskId && /^[0-9a-f-]{36}$/.test(root.taskId), '入口任务 ID 无效')
  checkPublic(root.output)
  mkdirSync('lab/results', { recursive: true, mode: 0o700 })
  const file = 'lab/results/report-' + root.taskId + '.md'
  writeFileSync(file, root.output, { mode: 0o600 })
  console.log('产物', file)
  const scenario =
    chosen ??
    (sent
      ? 'report'
      : (Object.keys(scenarios) as ScenarioName[]).find(
          (name) => scenarios[name].text === root.text,
        ))
  if (sent) assert(!interrupted.length, '本次服务间追踪中断，请检查 traceparent 的传递')
  if (scenario) {
    verifyDeliverables(scenario, tasks, id)
    await verifySources(root, scenario)
    console.log(scenario, '场景核验通过')
  } else {
    console.log('自定义任务已核对协议事件、成果与画布。使用 --scenario 可追加场景验收。')
  }
}
