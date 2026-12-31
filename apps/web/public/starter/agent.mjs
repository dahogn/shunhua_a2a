// Node.js 24 · npm install --save-exact @a2a-js/sdk@1.3.0 express@5.2.1
// node agent.mjs
/* global URL, AbortSignal, fetch, console */
import { Buffer } from 'node:buffer'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import process from 'node:process'
import express from 'express'
import { AgentCard, Message, SendMessageRequest, TaskState } from '@a2a-js/sdk'
import { ClientFactory, JsonRpcTransportFactory } from '@a2a-js/sdk/client'
import { DefaultRequestHandler, InMemoryTaskStore, STATE_HEADERS_KEY } from '@a2a-js/sdk/server'
import { jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express'

const host = process.env.SHU_HOST ?? '127.0.0.1'
const port = Number(process.env.SHU_PORT ?? 4400)
const english = process.argv.includes('--lang=en') || process.env.SHU_LANG === 'en'
const name = process.env.SHU_NAME?.trim() || (english ? 'Checklist assistant' : '待办清单助手')
const endpoint = process.env.SHU_ENDPOINT
const key = process.env.SHU_KEY
const inbound = process.env.SHU_INBOUND_TOKEN
if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(english ? 'Check SHU_HOST and SHU_PORT' : '请检查 SHU_HOST 和 SHU_PORT')
}
if (Boolean(key) !== Boolean(endpoint))
  throw new Error(
    english ? 'Set SHU_ENDPOINT and SHU_KEY together' : '请同时设置 SHU_ENDPOINT 与 SHU_KEY',
  )
if (endpoint && !/^shu_agent_[\w-]{43}$/.test(key))
  throw new Error(
    english
      ? 'Set SHU_KEY to the client key of the delegating agent'
      : 'SHU_KEY 请使用发起委托的智能体自己的 Client 密钥',
  )
if (endpoint && !inbound)
  throw new Error(
    english
      ? 'Set a separate SHU_INBOUND_TOKEN to enable delegation'
      : '启用委托请配置独立的 SHU_INBOUND_TOKEN',
  )
if (
  inbound !== undefined &&
  (inbound === key ||
    !/^(?!shu_(?:agent|user)_)(?:[a-fA-F0-9]{64}|[\w-]{43})$/.test(inbound) ||
    new Set(inbound).size < 8)
) {
  throw new Error(
    english
      ? 'Use a separate 32-byte random value encoded as hex or base64url for SHU_INBOUND_TOKEN'
      : 'SHU_INBOUND_TOKEN 请使用独立的 32 字节随机值，以 hex 或 base64url 编码',
  )
}
const containsSecret = (value) =>
  (key && value.includes(key)) || (inbound && value.includes(inbound))

// 监听地址可以和反向代理公布的地址不同。卡片地址完全由部署者决定。
function address(value, field) {
  const url = URL.canParse(value) && new URL(value)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    /[?#]/.test(value)
  ) {
    throw new Error(
      english
        ? 'Check ' + field + '. Remove credentials, queries and fragments.'
        : '请检查 ' + field + ' 的地址，禁止包含凭证、查询参数或片段',
    )
  }
  return url
}

const published = address(process.env.SHU_ORIGIN ?? 'http://127.0.0.1:' + port, 'SHU_ORIGIN')
if (published.pathname !== '/')
  throw new Error(
    english
      ? 'SHU_ORIGIN must include only the scheme, host and optional port'
      : 'SHU_ORIGIN 只包含协议、主机和可选端口',
  )
if ([published.href, name, host, endpoint ?? ''].some(containsSecret)) {
  throw new Error(english ? 'Remove credentials from names and URLs' : '名称和地址中禁止包含凭证')
}
const rpc = (url) => ({ url, protocolBinding: 'JSONRPC', protocolVersion: '1.0' })
const example = english
  ? 'Check order; Contact warehouse; Check order'
  : '核对订单；联系仓库；核对订单'
const description = english
  ? 'Make a numbered checklist from lines or semicolon-separated items, keeping the first occurrence of each item.'
  : '将用分号或换行分隔的工作事项去重，按原顺序生成编号清单。'
const card = AgentCard.fromJSON({
  name,
  description: endpoint
    ? english
      ? 'Organize tasks or send text after “Delegate:” to a configured service.'
      : '整理工作事项，也可将「委托：」后的文字交给指定的下游服务。'
    : description,
  version: '1.0.0',
  capabilities: {},
  ...(inbound && {
    securitySchemes: { Bearer: { httpAuthSecurityScheme: { scheme: 'bearer' } } },
    securityRequirements: [{ schemes: { Bearer: { list: [] } } }],
  }),
  supportedInterfaces: [rpc(published.origin + '/rpc')],
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  skills: [
    {
      id: 'checklist',
      name: english ? 'Organize tasks' : '整理待办',
      description,
      tags: english ? ['office', 'tasks'] : ['办公', '待办'],
      examples: [example],
    },
    ...(endpoint
      ? [
          {
            id: 'delegate',
            name: english ? 'Delegate to a service' : '委托下游',
            description: english
              ? 'Send the text after the colon to a preconfigured service. Messages are shared in the space and may incur charges.'
              : '把冒号后的文本发送到负责人配置的服务。消息会在空间内共享，可能产生费用。',
            tags: english ? ['collaboration'] : ['协作'],
            examples: [(english ? 'Delegate: ' : '委托：') + example],
          },
        ]
      : []),
  ],
})

// 替换这个函数并同步上方的技能描述，就可以接入自己的业务逻辑。
function checklist(text) {
  const items = [
    ...new Set(
      text
        .split(/[;；\r\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ]
  if (!items.length)
    return english
      ? 'Separate tasks with semicolons or line breaks.'
      : '请用分号或换行分隔待办事项。'
  const rows = items.map((item, index) => index + 1 + '. ' + item)
  const title = english
    ? `Checklist (${items.length} ${items.length === 1 ? 'item' : 'items'})`
    : '待办清单（' + items.length + ' 项）'
  return [title, ...rows].join('\n')
}

// 可选。只信任预先核对过的同空间 JSONRPC 接口，禁止跟随重定向。
async function gateway(value) {
  const url = address(value, 'SHU_ENDPOINT')
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (
    (!local && url.protocol !== 'https:') ||
    !/^\/spaces\/[\w-]+\/agents\/[\w-]+\/?$/.test(url.pathname)
  ) {
    throw new Error(
      english
        ? 'Set SHU_ENDPOINT to the full gateway JSONRPC URL. Use HTTPS for remote hosts.'
        : 'SHU_ENDPOINT 需填写网关 JSONRPC 完整地址，非本机请使用 HTTPS',
    )
  }
  const transport = new JsonRpcTransportFactory({
    fetchImpl: (_, init) => fetch(url, { ...init, redirect: 'error' }),
  })
  return new ClientFactory({ transports: [transport] }).createFromAgentCard(
    AgentCard.fromJSON({ supportedInterfaces: [rpc(url.href)] }),
  )
}
const client = endpoint ? await gateway(endpoint) : undefined

function readText(parts) {
  return parts
    .filter((part) => part.content?.$case === 'text')
    .map((part) => part.content.value)
    .join('\n')
    .trim()
}

async function delegate(text, link, traceparent) {
  const request = SendMessageRequest.fromJSON({
    message: {
      role: 'ROLE_USER',
      messageId: randomUUID(),
      parts: [{ text }],
      metadata: { starterDelegated: true },
    },
  })
  // 只传本次请求的关联标记和网关追踪头，业务身份始终使用助手自己的密钥。
  const serviceParameters = { Authorization: 'Bearer ' + key }
  if (link) serviceParameters['X-Shunhua-Parent-Link'] = link
  if (traceparent) serviceParameters.traceparent = traceparent
  const result = await client.sendMessage(request, {
    serviceParameters,
    signal: AbortSignal.timeout(30_000),
  })
  if (result.parts) return readText(result.parts)
  if (result.status?.state === TaskState.TASK_STATE_COMPLETED) {
    const output = readText(result.artifacts.flatMap((artifact) => artifact.parts))
    return output || readText(result.status.message?.parts ?? [])
  }
}

async function reply(message, link, traceparent) {
  const text = readText(message.parts)
  if (!text || text.length > 4000 || message.parts.some((p) => p.content?.$case !== 'text')) {
    return english
      ? 'Send 1 to 4,000 characters of plain text.'
      : '请发送 1 到 4000 个字符的纯文本。'
  }
  const sensitive = (value) => containsSecret(value) || (link && value.includes(link))
  if (sensitive(text))
    return english
      ? 'Remove credentials and correlation tokens before sending.'
      : '请移除凭证和关联标记后再发送。'
  const prefix = /^(?:委托|delegate)[:：]/i
  if (!prefix.test(text)) return checklist(text)
  if (!client)
    return english
      ? 'No downstream service is configured. Send your tasks directly.'
      : '此服务未配置下游，请直接发送待办事项。'
  const work = text.replace(prefix, '').trim()
  if (!work || message.metadata?.starterDelegated || prefix.test(work)) {
    return english
      ? 'Add text after “Delegate:”. Only one level of delegation is allowed.'
      : '请在「委托：」后填写正文，最多委托一次。'
  }
  try {
    const answer = await delegate(work, link, traceparent)
    if (answer && !sensitive(answer)) return answer
  } catch {
    // 下游错误可能含有敏感内容。结果未知时禁止自动重发。
  }
  return english
    ? 'No downstream text was received. Check the call history in your space.'
    : '未取得下游文本结果，请先核对空间调用记录。'
}

const requestHandler = new DefaultRequestHandler(card, new InMemoryTaskStore(), {
  async execute({ userMessage, contextId, context }, bus) {
    const headers = context.state.get(STATE_HEADERS_KEY)
    const link = headers?.['x-shunhua-invocation-link']
    const trace = headers?.traceparent
    const text = await reply(
      userMessage,
      typeof link === 'string' && /^shl_[A-Za-z0-9+/]{40,128}={0,2}$/.test(link) ? link : undefined,
      typeof trace === 'string' && /^00-[a-f0-9]{32}-[a-f0-9]{16}-0[01]$/.test(trace)
        ? trace
        : undefined,
    )
    const data = Message.fromJSON({
      role: 'ROLE_AGENT',
      messageId: randomUUID(),
      contextId,
      parts: [{ text }],
    })
    bus.publish({ kind: 'message', data })
    bus.finished()
  },
  async cancelTask(_, bus) {
    bus.finished()
  },
})

const app = express()
const cardPath = '/.well-known/agent-card.json'
app.get(cardPath, (_, res) => res.json(AgentCard.toJSON(card)))
app.options('/rpc', (_, res) => res.sendStatus(204))
if (inbound) {
  // 先验证网关，再将消息交给 SDK。卡片和可达性检查不携带凭证。
  const expected = Buffer.from(inbound)
  app.use('/rpc', (req, res, next) => {
    const supplied = Buffer.from(/^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '')
    if (
      req.headersDistinct.authorization?.length !== 1 ||
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      return res.set('WWW-Authenticate', 'Bearer').sendStatus(401)
    }
    delete req.headers.authorization
    next()
  })
  // 拦截误填在请求 ID、上下文、正文或委托标记中的凭证，避免回显或转发。
  const parse = express.json()
  app.use('/rpc', (req, res, next) => {
    parse(req, res, (error) => {
      if (
        error ||
        containsSecret(JSON.stringify(req.body ?? {})) ||
        containsSecret(req.get('X-Shunhua-Invocation-Link') ?? '')
      ) {
        return res.sendStatus(400)
      }
      next()
    })
  })
}
app.use('/rpc', jsonRpcHandler({ requestHandler, userBuilder: UserBuilder.noAuthentication }))
const server = app.listen(port, host, (error) => {
  if (error)
    throw new Error(
      english
        ? 'Could not start. Check the listen address and port.'
        : '启动失败，请检查监听地址和端口占用',
    )
  console.log('Agent Card ' + published.origin + cardPath)
})
process.once('SIGTERM', () => server.close())
