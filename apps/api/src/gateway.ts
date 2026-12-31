import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { upstreamClient } from './upstream.js'
import {
  Router,
  text,
  type Request,
  type Response as Outgoing,
  type ErrorRequestHandler,
} from 'express'
import {
  HttpException,
  NotFoundException,
  Injectable,
  Inject,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common'
import {
  allowsAnonymous,
  badResponse,
  cardAddress,
  closeHttpConnections,
  closeGrpcConnections,
  codes,
  envelope,
  formatSSEErrorEvent,
  formatSSEEvent,
  grpcServer,
  privateGatewayValue,
  restError,
  type Channel,
  type Reply,
  legacyVersion,
  mixedSendResult,
  negotiateExtensions,
  sharesLegacyEndpoint,
  parseRequest,
  proxyCard,
  RpcError,
  service,
  SSE_HEADERS,
  waiting,
} from '@shunhua/a2a'
import { catalog } from './catalog.js'
import { authenticated } from './credentials.js'
import { admission, admitted, gatewayDiagnostic, resolveTarget } from './gateway-route.js'
import { traceContext } from './trace.js'
import { Database } from './database.js'
import { delegation, invocationLink, reserveDelegation } from './delegation.js'
import type { Prisma } from './generated/prisma/client.js'
import { Tasks } from './tasks.js'
import {
  attachConversation,
  conversationHeader,
  finishReceiving,
  receivers,
  saveState,
  sends,
} from './conversations.js'
import { GatewayError, classify } from './diagnostics.js'
import { operations, rpcBodyLimit, terminalTaskStates, type Failure } from '@shunhua/contracts'
import { frame } from './observation.js'
import { tunnel } from './tunnels.js'
import { bodyState, retentionFor } from './retention.js'
import { connectionIdleMs, Deadline, timeouts, traffic } from './traffic.js'
import { targetCircuit } from './circuit.js'
import { authorize, authScope, readAccess, rejected } from './upstream-auth.js'

export async function forward(
  db: Database,
  req: Request,
  res: Outgoing,
  { route, card, access }: Awaited<ReturnType<typeof resolveTarget>>,
  raw: unknown,
  playgroundUserId?: string,
  rest = false,
) {
  const browser = new AbortController()
  res.once('close', () => browser.abort())
  if (res.destroyed) browser.abort()
  const channel: Channel = {
    binding: rest ? 'HTTP+JSON' : 'JSONRPC',
    traceparent: req.get('traceparent'),
    parentLink: req.get('X-Shunhua-Parent-Link'),
    version: req.get('A2A-Version') ?? req.query['A2A-Version'],
    extensions: req.get('A2A-Extensions') ?? req.query['A2A-Extensions'],
    disconnected: browser.signal,
    activate(value) {
      if (!res.headersSent) res.set('A2A-Extensions', value)
    },
    async write(reply, signal) {
      if (browser.signal.aborted) return
      if (!res.headersSent) res.set({ ...SSE_HEADERS, 'Cache-Control': 'no-store' })
      if (!res.write(formatSSEEvent(rest ? reply.result : reply))) {
        if (!playgroundUserId) await once(res, 'drain', { signal })
        else {
          // 断开或积压的网页只失去实时预览，服务端继续保存上游事件。
          const drain = AbortSignal.any([browser.signal, signal, AbortSignal.timeout(2000)])
          await once(res, 'drain', { signal: drain }).catch(() => res.destroy())
        }
      }
    },
    finish(reply, transportStatus, retryAfterSeconds) {
      if (!reply) return res.end()
      if (!res.headersSent && transportStatus) {
        res.status(transportStatus)
        if (retryAfterSeconds) res.set('Retry-After', String(retryAfterSeconds))
      }
      if (rest && reply.error) {
        const { status, body } = restError(reply.error, transportStatus)
        if (res.headersSent) return res.end(formatSSEErrorEvent(body))
        return res.status(status).json(body)
      }
      if (res.headersSent)
        return res.end(
          res.get('Content-Type')?.startsWith('application/json')
            ? JSON.stringify(reply)
            : reply.error
              ? formatSSEErrorEvent(reply)
              : formatSSEEvent(reply),
        )
      res.type('application/json').json(rest ? reply.result : reply)
    },
  }
  return execute(
    db,
    channel,
    { route, card, access },
    raw,
    playgroundUserId
      ? {
          userId: playgroundUserId,
          conversation: req.get(conversationHeader),
          attach(id, stream, invocationId) {
            res.set(conversationHeader, id)
            res.set('X-Shunhua-Invocation-Id', invocationId)
            // 网页首发在登记成功时即可按会话观测，慢服务可能很久才返回第一帧。
            if (req.get(conversationHeader)) return
            const type = stream ? 'text/event-stream' : 'application/json'
            if (req.get('Accept') !== type) return
            res.set(stream ? SSE_HEADERS : { 'Content-Type': type })
            res.set('Cache-Control', 'no-store')
            // 让等待正文的代理立即转发响应头。SSE 注释和 JSON 前导空白均不产生业务消息。
            res.write(stream ? ': connected\n\n' : ' ')
          },
        }
      : undefined,
  )
}

export async function execute(
  db: Database,
  channel: Channel,
  { route, card, access }: Omit<Awaited<ReturnType<typeof resolveTarget>>, 'endpoint'>,
  raw: unknown,
  playground?: {
    userId: string
    conversation?: string
    attach?(id: string, stream: boolean, invocationId: string): void
    recovering?: string
  },
) {
  const start = performance.now()
  const parsed = envelope.safeParse(raw)
  const request =
    parsed.success && !privateGatewayValue.test(JSON.stringify(parsed.data)) ? parsed.data : null
  const endpoint = service(card)
  const legacy = legacyVersion(endpoint.protocolVersion)
  const url = cardAddress(endpoint.url)
  const { upstreamCipher } = access
  let rejectCredential: (() => void) | undefined
  const method = operations.find((name) => name === request?.method) ?? 'Invalid'
  const { spaceId, caller, targetId } = route
  const tasks = new Tasks(db, { spaceId, caller, targetId })
  const receiver = playground ? new AbortController() : undefined
  const disconnected = receiver?.signal ?? channel.disconnected
  // REST 和 gRPC 没有 JSON-RPC 请求编号，只保存解码后的操作和正文。
  const record = (
    sequence: number,
    value: NonNullable<typeof request> | Reply,
    retain: boolean,
  ) => {
    if (channel.binding === 'JSONRPC') return frame(sequence, value, retain)
    if ('method' in value)
      return frame(sequence, { method: value.method, params: value.params ?? {} }, retain)
    return frame(sequence, value.error ? { error: value.error } : { result: value.result }, retain)
  }
  let sequence = 1
  const parent = await delegation(db, route, channel.parentLink, method)
  const trace = traceContext(channel.traceparent)
  const log = await db.$transaction(async (tx) => {
    const policy = await retentionFor(tx, spaceId)
    const keep = !policy.bodyRemoved
    return tx.invocation.create({
      data: {
        ...route,
        ...policy,
        deadlineAt: new Date(policy.startedAt.getTime() + timeouts.total),
        ...parent?.link,
        ...trace.fields,
        upstreamVersion: endpoint.protocolVersion,
        agentVersion: card.version,
        snapshotId: access.snapshotId,
        changeId: access.lastChangeId,
        clientBinding: channel.binding,
        upstreamBinding: endpoint.protocolBinding,
        method,
        status: 'RUNNING',
        events: {
          create: {
            ...(request
              ? record(sequence, request, keep)
              : frame(sequence, { invalid: true }, keep)),
            occurredAt: policy.startedAt,
          },
        },
      },
      select: { id: true, bodyRemoved: true, bodyExpiresAt: true },
    })
  })
  const logId = log.id
  const keep = () => bodyState(log) === 'available'
  let taskState: string | undefined
  let conversation: Awaited<ReturnType<typeof attachConversation>>
  let observed: Awaited<ReturnType<Tasks['observe']>> | undefined
  let status = 'ERROR'
  let failure: Failure | undefined
  let notForwarded = false
  let finalReply: Reply | undefined
  let transportStatus: 429 | 503 | 504 | undefined
  let release: (() => void) | undefined
  const deadline = new Deadline(disconnected)
  const { signal } = deadline
  try {
    if (!request)
      throw raw === undefined
        ? new RpcError(codes.PARSE_ERROR, 'Parse error')
        : new RpcError(codes.INVALID_REQUEST, 'Invalid request')
    const { id } = request
    const call = parseRequest(request, channel.version, card)
    const negotiation = negotiateExtensions(card, channel.extensions, method)
    await tasks.authorize(call)
    signal.throwIfAborted()
    release = await traffic.acquire(route, method)
    await reserveDelegation(db, spaceId, method, parent)
    if (playground) {
      conversation = await attachConversation(
        db,
        { spaceId, targetId, userId: playground.userId },
        playground.conversation,
        logId,
        method,
        call,
        playground.recovering,
      )
      if (conversation) {
        if (receiver && conversation.receiverId === logId) receivers.set(logId, receiver)
        if (!channel.disconnected.aborted)
          playground.attach?.(conversation.id, !!call.stream, logId)
      }
    }
    const factors = readAccess(targetId, url.href, access)?.factors ?? []
    if (!factors.length && !allowsAnonymous(card)) throw new GatewayError('AUTH')
    const scope = upstreamCipher ? authScope(targetId, upstreamCipher) : undefined
    const client = async () => {
      signal.throwIfAborted()
      const auth = await waiting(signal, authorize(factors, scope))
      if (scope) rejectCredential = () => rejected(scope, factors, auth)
      signal.throwIfAborted()
      return upstreamClient({
        pool: { key: targetId + ':' + access.syncedAt.getTime(), idleMs: connectionIdleMs },
        traceparent: trace.traceparent,
        negotiation,
        tunnel: access.connectorHash ? () => tunnel(targetId, access.syncedAt) : undefined,
        endpoint,
        url,
        auth,
        invocationLink: sends.includes(method)
          ? invocationLink(spaceId, targetId, logId)
          : undefined,
        channel,
        deadline,
        method,
        id,
        call,
      })
    }
    const success = () => {
      status =
        taskState === 'TASK_STATE_FAILED' || taskState === 'TASK_STATE_REJECTED' ? 'FAILED' : 'OK'
      if (status === 'FAILED') failure = 'TASK'
    }

    await targetCircuit(targetId, access.syncedAt).run(method, async () => {
      if (call.stream) {
        let received = false
        for await (const reply of (await client()).results()) {
          signal.throwIfAborted()
          const event = await tasks.observe(method, reply.result, !received)
          taskState = event.state ?? taskState
          const data = record(++sequence, reply, keep())
          const persist = (tx: Prisma.TransactionClient) =>
            !received || event.state
              ? tx.invocation.update({
                  where: { id: logId },
                  data: {
                    ...tasks.binding,
                    taskState,
                    ...(!received && {
                      forwardedAt: deadline.forwardedAt,
                      firstResponseAt: deadline.firstResponseAt,
                    }),
                    events: { create: data },
                  },
                  select: { id: true },
                })
              : tx.invocationEvent.create({
                  data: { invocationId: logId, ...data },
                  select: { sequence: true },
                })
          if (conversation && (event.state || !received)) {
            const row = conversation
            await db.$transaction(async (tx) => {
              await persist(tx)
              await saveState(tx, row, event)
            })
          } else await persist(db)
          signal.throwIfAborted()
          await channel.write(reply, signal)
          received = true
          if (
            event.kind === 'message' ||
            (event.state && terminalTaskStates.has(event.state)) ||
            conversation?.execution === 'idle'
          )
            break
        }
        signal.throwIfAborted()
        if (!received) throw badResponse()
        // EOF 只代表这次接收结束。任务状态以最近一条已核验的快照或更新为准。
        success()
      } else if (call.list) {
        const result = await tasks.list(call.list, async (pageToken) => {
          const reply = await (await client()).invoke({ ...(call.params as object), pageToken })
          return reply.result
        })
        signal.throwIfAborted()
        finalReply = { jsonrpc: '2.0', id, result }
        success()
      } else {
        const reply = await (await client()).invoke()
        if (
          endpoint.protocolBinding === 'JSONRPC' &&
          !legacy &&
          method === 'SendMessage' &&
          !endpoint.tenant &&
          sharesLegacyEndpoint(card, endpoint.url)
        )
          reply.result = mixedSendResult(reply.result)
        observed = await tasks.observe(method, reply.result)
        taskState = observed.state
        signal.throwIfAborted()
        success()
        finalReply = reply
      }
    })
  } catch (error) {
    if (!disconnected.aborted) {
      failure = deadline.failure ?? classify(error)
      if (failure === 'AUTH') rejectCredential?.()
      if (
        failure === 'RATE_LIMIT' ||
        failure === 'CONCURRENCY_LIMIT' ||
        failure.startsWith('CHAIN_')
      )
        transportStatus = 429
      else if (failure === 'CIRCUIT_OPEN') transportStatus = 503
      else if (deadline.failure) transportStatus = 504
      const safe =
        !request && error instanceof RpcError
          ? error
          : new GatewayError(failure, error instanceof RpcError ? error.code : undefined)
      // 只有本次转发进程能确认投递尚未开始。失联后不能从缺失的时间戳推断未投递。
      notForwarded = !!playground && sends.includes(method) && !deadline.forwardedAt
      finalReply = {
        jsonrpc: '2.0',
        id: request?.id ?? null,
        error: {
          code: safe.code,
          message: safe.message,
          ...(notForwarded && { data: { delivery: 'not_forwarded' } }),
        },
      }
    } else if (
      conversation &&
      (disconnected.reason === 'TASK_STATE_CANCELED' ||
        (await db.playgroundConversation.findUnique({
          where: {
            id: conversation.id,
            lastSendId: conversation.lastSendId,
            taskState: 'TASK_STATE_CANCELED',
          },
          select: { id: true },
        })))
    ) {
      // 取消已由独立调用确认。原流正常收尾，保留它实际收到的帧和状态。
      status = 'OK'
    } else {
      status = 'DISCONNECTED'
      failure = 'DISCONNECTED'
    }
  } finally {
    deadline.close()
    release?.()
    receivers.delete(logId)
  }
  // JSON-RPC 的自定义错误码可能超出 PostgreSQL integer 范围，原数值仍保留在响应帧中。
  const code = finalReply?.error?.code
  const finish = (tx: Prisma.TransactionClient) =>
    tx.invocation.update({
      where: { id: logId },
      data: {
        durationMs: Math.round(performance.now() - start),
        forwardedAt: deadline.forwardedAt,
        firstResponseAt: deadline.firstResponseAt,
        rpcCode: code !== undefined && code >= -2147483648 && code <= 2147483647 ? code : null,
        status,
        taskState,
        failure,
        finishedAt: new Date(),
        ...tasks.binding,
        ...(finalReply && { events: { create: record(sequence + 1, finalReply, keep()) } }),
      },
    })
  if (conversation) {
    const row = conversation,
      event = observed
    const cancel = method === 'CancelTask'
    const previous = row.receiverId
    await db.$transaction(async (tx) => {
      await finish(tx)
      if (event) await saveState(tx, row, event, cancel)
      await finishReceiving(
        tx,
        row,
        logId,
        method,
        notForwarded ? 'not_forwarded' : status === 'OK' ? 'ok' : 'failed',
        !!card.capabilities.streaming,
      )
    })
    if (cancel && previous && !row.receiverId && row.taskState === 'TASK_STATE_CANCELED')
      receivers.get(previous)?.abort(row.taskState)
  } else await finish(db)
  if (!channel.disconnected.aborted)
    channel.finish(
      finalReply,
      transportStatus,
      failure === 'RATE_LIMIT' || failure === 'CONCURRENCY_LIMIT' ? 1 : undefined,
    )
}

export function gateway(db: Database) {
  const router = Router()
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.get('/', async (req, res) => {
    res.json(
      await authenticated(db, req.get('Authorization'), async (tx, { membership }) => {
        return tx.space.findMany({
          where: membership,
          select: { id: true, name: true },
        })
      }),
    )
  })
  router.get('/:spaceId/agents', async (req, res) => {
    res.json(
      await authenticated(db, req.get('Authorization'), async (tx, caller) => {
        return (await catalog(tx, req.params.spaceId, caller)).list(req.query.q)
      }),
    )
  })
  const base = '/:spaceId/agents/:targetId'
  async function resolve(req: Request, binding: 'HTTP+JSON' | 'JSONRPC', method: unknown) {
    const spaceId = String(req.params.spaceId),
      targetId = String(req.params.targetId)
    return admitted(
      await authenticated(db, req.get('Authorization'), (tx, caller) =>
        admission(tx, spaceId, targetId, caller, binding, method, req.get('traceparent')),
      ),
    )
  }
  router.get(base + '/.well-known/agent-card.json', async (req, res) => {
    const { card, endpoint } = await authenticated(db, req.get('Authorization'), (tx, caller) =>
      resolveTarget(
        tx,
        String(req.params.spaceId),
        String(req.params.targetId),
        caller,
        'discover',
      ),
    )
    res.json(proxyCard(card, endpoint))
  })
  const rest = base + '/rest'
  const handle = (method: string) => async (req: Request, res: Outgoing) => {
    const target = await resolve(req, 'HTTP+JSON', method)
    const params = restParams(req)
    await forward(
      db,
      req,
      res,
      target,
      {
        jsonrpc: '2.0',
        id: randomUUID(),
        method,
        params,
      },
      undefined,
      true,
    )
  }
  router.use(
    rest,
    text({ type: ['application/json', 'application/a2a+json'], limit: rpcBodyLimit }),
  )
  router.post(rest + '/message\\:send', handle('SendMessage'))
  router.post(rest + '/message\\:stream', handle('SendStreamingMessage'))
  router.get(rest + '/tasks', handle('ListTasks'))
  router.get(rest + '/tasks/:id', handle('GetTask'))
  router.post(rest + '/tasks/:id\\:cancel', handle('CancelTask'))
  router.post(rest + '/tasks/:id\\:subscribe', handle('SubscribeToTask'))
  router.get(rest + '/extendedAgentCard', handle('GetExtendedAgentCard'))
  router.all(
    rest + '/tasks/:id/pushNotificationConfigs{/:config}',
    handle('GetTaskPushNotificationConfig'),
  )
  router.post(
    base + '/',
    text({ type: ['application/json', 'application/a2a+json'], limit: rpcBodyLimit }),
    async (req, res) => {
      let raw: unknown
      try {
        raw = JSON.parse(req.body)
      } catch {
        raw = undefined
      }
      const method = raw && typeof raw === 'object' && 'method' in raw ? raw.method : undefined
      const target = await resolve(req, 'JSONRPC', method)
      await forward(db, req, res, target, raw)
    },
  )
  const errors: ErrorRequestHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err)
    const status = err instanceof HttpException ? err.getStatus() : err.status === 413 ? 413 : 500
    gatewayDiagnostic(req.path.includes('/rest/') ? 'HTTP+JSON' : 'JSONRPC', status)
    if (status === 401) res.set('WWW-Authenticate', 'Bearer')
    res.sendStatus(status)
  }
  router.use(errors)
  return router
}

function restParams(req: Request) {
  const id = req.params.id
  if (req.method === 'GET') {
    const params: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(req.query)) {
      if (key === 'A2A-Version' || key === 'A2A-Extensions') continue
      if (typeof value !== 'string' || key === 'id' || key === 'tenant') return null
      if (key === 'includeArtifacts') {
        if (!['true', 'false'].includes(value)) return null
        params[key] = value === 'true'
      } else if (key === 'historyLength' || key === 'pageSize') {
        if (!/^\d{1,9}$/.test(value)) return null
        params[key] = Number(value)
      } else if (['contextId', 'status', 'pageToken', 'statusTimestampAfter'].includes(key))
        params[key] = value
    }
    return id ? { ...params, id } : params
  }
  try {
    const body = req.body ? JSON.parse(req.body) : {}
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null
    if (id && body.id !== undefined && body.id !== id) return null
    return id ? { ...body, id } : body
  } catch {
    return null
  }
}

@Injectable()
export class GrpcGateway implements OnModuleInit, OnModuleDestroy {
  private close?: () => void
  constructor(@Inject(Database) private db: Database) {}
  async onModuleInit() {
    this.close = await grpcServer(
      process.env.HOST ?? '127.0.0.1',
      Number(process.env.GRPC_PORT ?? 50051),
      rpcBodyLimit,
      async (authorization, tenant, raw, channel) => {
        const target = await authenticated(this.db, authorization, (tx, caller) => {
          const route = /^([\w-]+)\.([\w-]+)$/.exec(tenant)
          if (!route) throw new NotFoundException()
          return admission(
            tx,
            route[1],
            route[2],
            caller,
            'GRPC',
            'method' in raw ? raw.method : undefined,
            channel.traceparent,
          )
        }).catch((error) => {
          gatewayDiagnostic('GRPC', error instanceof HttpException ? error.getStatus() : 500)
          throw error
        })
        await execute(this.db, channel, admitted(target), raw)
      },
    )
  }
  onModuleDestroy() {
    this.close?.()
    closeHttpConnections()
    closeGrpcConnections()
  }
}
