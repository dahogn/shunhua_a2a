import { createHash, randomUUID } from 'node:crypto'
import {
  SendMessageRequest,
  CancelTaskRequest,
  TaskState,
  taskStateToJSON,
  Part,
} from '@a2a-js/sdk'
import {
  ClientFactory,
  DefaultAgentCardResolver,
  JsonRpcTransportFactory,
} from '@a2a-js/sdk/client'
import type { RequestHeaders } from '@a2a-js/sdk/server'
import { z } from 'zod'
import { budget } from './budget.ts'
import { reference, type Reference } from './research.ts'

export type Identity = { id: string; space: string; token: string; key: string; peers: string[] }
export type Origin = { messageId: string; link?: string; traceparent?: string }

// 只有本次请求收到的两个关联头可用于下一跳。模型上下文、附件和服务配置中都不携带它们。
export function fromRequest(messageId: string, headers?: RequestHeaders): Origin {
  const link = headers?.['x-shunhua-invocation-link']
  const parent = headers?.traceparent
  return {
    messageId,
    link: typeof link === 'string' ? link : undefined,
    traceparent: typeof parent === 'string' ? parent : undefined,
  }
}

export function content(parts: Part[]) {
  return parts
    .map(({ content }) => {
      if (content?.$case === 'text') return content.value
      if (content?.$case === 'data') return '\n附加材料（JSON）\n' + JSON.stringify(content.value)
      return ''
    })
    .join('')
    .trim()
}

const route = z.object({
  path: z.array(z.string().uuid()),
  requests: z.array(z.string().length(43)),
  deadline: z.number().int(),
})
export type Trace = z.infer<typeof route>
function fingerprint(id: string, text: string) {
  return createHash('sha256')
    .update(id + '\n' + text.normalize('NFKC').replace(/\s+/g, ' ').trim())
    .digest('base64url')
}
export function trace(id: string, text: string, meta?: unknown): Trace {
  const deadline = Date.now() + budget.timeout
  const parent = route.parse(meta ?? { path: [], requests: [], deadline })
  const request = fingerprint(id, text)
  if (parent.path.length !== parent.requests.length || parent.requests.includes(request))
    throw new Error('重复委托')
  return {
    path: [...parent.path, id],
    requests: [...parent.requests, request],
    deadline: Math.min(deadline, parent.deadline),
  }
}
const service = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string(),
  gatewayCardUrl: z.string().url(),
  defaultInputModes: z.array(z.string()).optional(),
})
const receipt = z.object({
  caller: z.string().uuid(),
  target: z.string().uuid(),
  parentMessageId: z.string(),
  messageId: z.string().uuid(),
  taskId: z.string(),
  state: z.string().startsWith('TASK_STATE_'),
})
type Receipt = z.infer<typeof receipt>

// 下游先返回本次直接委托，再返回该委托已确认的后续调用。
// 检查每条回执能否接回本次请求。调用方身份与真实状态仍以网关事件为准。
function children(parent: Receipt, nested: unknown[]) {
  const parents = new Map([[parent.messageId, parent.target]])
  const calls: Receipt[] = []
  for (const item of nested) {
    const { data } = receipt.safeParse(item)
    if (!data || parents.get(data.parentMessageId) !== data.caller || parents.has(data.messageId))
      continue
    parents.set(data.messageId, data.target)
    calls.push(data)
  }
  return calls
}

export function collaborators(
  identity: Identity,
  route: Trace,
  signal: AbortSignal,
  refs: Map<string, Reference>,
  progress: (s: string) => void,
  origin: Origin,
  gateway = 'http://api:3000',
) {
  const base = '/spaces/' + identity.space + '/agents'
  const found = new Map<string, z.infer<typeof service>>()
  let discovery: ReturnType<typeof refresh> | undefined
  const used = new Set(route.requests)
  const busy = new Set<string>()
  const calls: Receipt[] = []
  const results: { author: string; text: string }[] = []
  const headers = { Authorization: 'Bearer ' + identity.key }
  async function refresh() {
    const response = await fetch(gateway + base, { headers, redirect: 'error', signal })
    if (!response.ok) throw new Error('空间目录不可访问')
    const entries = service.array().parse(await response.json())
    found.clear()
    for (const entry of entries) {
      if (entry.id !== identity.id && identity.peers.includes(entry.id)) found.set(entry.id, entry)
    }
    return Array.from(found.values(), ({ id, name, description }) => ({
      id,
      name,
      description,
      waiting: route.path.includes(id),
      busy: busy.has(id),
    }))
  }
  function discover() {
    return (discovery ??= refresh().finally(() => {
      discovery = undefined
    }))
  }
  async function consult(
    id: string,
    question: string,
    include: number[] = [],
    data?: { x: number[]; y?: number[] },
  ) {
    // 委托材料里可能已有候选 ID。用本身份的空间目录确认目标和地址。
    if (!found.size) await discover()
    const entry = found.get(id)
    if (!entry) return '请从本空间目录中选择其他成员。'
    if (busy.has(id)) return '对方已拒绝本次任务，请使用现有材料，说明未完成的部分。'
    const work = [...new Set(include)].map((i) => results[i - 1])
    if (work.some((item) => !item)) return '请核对成果编号。'
    const material = [question, ...work.map((item) => item.text)].join(' ').toLowerCase()
    const sources = [...refs.values()].filter((r) => material.includes(r.doi.toLowerCase()))
    // A → B → A 可正常往返。若前一份 A → B 仍在等待，需先取得新成果再向 B 追问。
    const pending = route.path.some(
      (parent, i) => parent === identity.id && route.path[i + 1] === id,
    )
    if (pending && !work.length && !sources.length)
      return '同一双方的委托仍在等待。请先返回现有结果，或附上新成果再复核。'
    const attachment = data || work.length || sources.length ? { data, work, sources } : undefined
    const parts = [
      { text: question },
      ...(attachment ? [{ data: attachment, mediaType: 'application/json' }] : []),
    ]
    const messageId = randomUUID()
    const request = SendMessageRequest.fromJSON({
      message: {
        messageId,
        role: 'ROLE_USER',
        parts,
        metadata: { researchLab: route },
      },
    })
    const text = content(request.message!.parts)
    if (text.length > 64000) return '附件过长，请仅提交必要材料。'
    if (attachment && !entry.defaultInputModes?.includes('application/json')) {
      request.message!.parts = [Part.fromJSON({ text })]
    }
    const key = fingerprint(id, text)
    if (used.has(key)) return '相同任务和材料已委托给该同事，请复用已有结果或提供新问题。'
    used.add(key)
    progress('正在咨询' + entry.name)
    const rpc = base + '/' + id + '/'
    const cardPath = rpc + '.well-known/agent-card.json'
    const published = new URL(entry.gatewayCardUrl)
    if (published.pathname !== cardPath) throw new Error('卡片路径不匹配')
    // 卡片发布给浏览器的源可能是宿主机回环地址。只在受信任的内部网关传递凭证。
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== published.origin || ![cardPath, rpc].includes(url.pathname) || url.search)
        throw new Error('网关地址不匹配')
      const h = new Headers(init?.headers)
      h.set('Authorization', headers.Authorization)
      if (url.pathname === rpc) {
        if (origin.link) h.set('X-Shunhua-Parent-Link', origin.link)
        if (origin.traceparent) h.set('traceparent', origin.traceparent)
      }
      return fetch(gateway + url.pathname, {
        ...init,
        headers: h,
        redirect: 'error',
        signal: init?.signal ?? signal,
      })
    }
    const client = await new ClientFactory({
      cardResolver: new DefaultAgentCardResolver({ fetchImpl }),
      transports: [new JsonRpcTransportFactory({ fetchImpl })],
    }).createFromUrl(published.origin + rpc)
    signal.throwIfAborted()
    let taskId = '',
      output = '',
      state = TaskState.TASK_STATE_UNSPECIFIED
    const nested: unknown[] = []
    const evidence: Reference[] = []
    const cancel = () => {
      if (taskId)
        void client
          .cancelTask(CancelTaskRequest.fromJSON({ id: taskId }), {
            signal: AbortSignal.timeout(5000),
          })
          .catch(() => {})
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      for await (const event of client.sendMessageStream(request, { signal })) {
        const item = event.payload
        if (item?.$case === 'task') {
          taskId = item.value.id
          state = item.value.status?.state ?? state
        }
        if (item?.$case === 'message') {
          output = content(item.value.parts)
          break
        }
        if (item?.$case === 'artifactUpdate') {
          taskId ||= item.value.taskId
          const artifact = item.value.artifact
          for (const part of artifact?.parts ?? [])
            if (part.content?.$case === 'text') output += part.content.value
          const provided = reference.array().safeParse(artifact?.metadata?.sources)
          if (provided.success) evidence.push(...provided.data)
          const downstream = artifact?.metadata?.calls
          if (Array.isArray(downstream)) nested.push(...downstream)
        }
        if (item?.$case === 'statusUpdate') {
          taskId ||= item.value.taskId
          state = item.value.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED
        }
      }
      if ((taskId && state !== TaskState.TASK_STATE_COMPLETED) || !output) {
        if (state === TaskState.TASK_STATE_REJECTED) busy.add(id)
        progress(entry.name + '未交付完整结果')
        return '未获得完整结果，状态 ' + taskStateToJSON(state)
      }
      for (const source of evidence) refs.set(source.doi.toLowerCase(), source)
      progress('收到' + entry.name + '的成果')
      return { resultId: results.push({ author: entry.name, text: output }), output }
    } finally {
      signal.removeEventListener('abort', cancel)
      const direct: Receipt = {
        caller: identity.id,
        target: id,
        parentMessageId: origin.messageId,
        messageId,
        taskId,
        state: taskStateToJSON(state),
      }
      calls.push(direct, ...children(direct, nested))
    }
  }
  return { discover, consult, calls }
}
