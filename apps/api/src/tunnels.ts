import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import { isDeepStrictEqual } from 'node:util'
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  type OnModuleDestroy,
} from '@nestjs/common'
import { WebSocket, WebSocketServer } from 'ws'
import { connectorSource } from './connector.js'
import { clearCircuit } from './circuit.js'
import { Database } from './database.js'
import type { Prisma } from './generated/prisma/client.js'
import { digest } from './key-storage.js'
import { writeSpace } from './spaces.controller.js'
import { GatewayError } from './diagnostics.js'
import { TunnelWire } from './tunnel-wire.js'
import { supplements } from './input-forms.js'
import { recordCard } from './record-card.js'
import type { Card } from '@shunhua/a2a'

type Scope = {
  id: string
  spaceId: string
  managerId: string
  session: string
  connectorHash: string
}
type Grant = Scope & { rpcUrl: string; source: ReturnType<typeof connectorSource> }
type Link = { wire: TunnelWire; revision: number; checkedAt: Date; scope: Scope; db: Database }
const live = new Map<string, Link>()

function authorized(tx: Prisma.TransactionClient, scope: Scope) {
  const { id, spaceId, managerId, connectorHash, session } = scope
  return tx.agent.findFirst({
    where: {
      id,
      spaceId,
      managerId,
      connectorHash,
      disabled: false,
      space: { members: { some: { userId: managerId } } },
      manager: {
        disabled: false,
        mustChangePassword: false,
        sessions: { some: { id: session, expiresAt: { gt: new Date() } } },
      },
    },
    select: { id: true, cardUrl: true, name: true, syncedAt: true, card: true, inputForms: true },
  })
}

export function connectedSince(id: string, syncedAt: Date | null) {
  const link = live.get(id)
  return link &&
    link.revision === syncedAt?.getTime() &&
    link.wire.socket.readyState === WebSocket.OPEN
    ? link.checkedAt
    : null
}

export async function tunnel(id: string, syncedAt: Date) {
  const link = live.get(id)
  if (!link || link.revision !== syncedAt.getTime()) throw new GatewayError('CONNECTION')
  const valid = await authorized(link.db, link.scope)
  if (!valid || live.get(id) !== link || valid.syncedAt?.getTime() !== link.revision) {
    link.wire.socket.close(1008, 'authorization')
    throw new GatewayError('CONNECTION')
  }
  return link.wire
}

const denied = () => new ForbiddenException('隧道授权不可用')
const heartbeat = 15000

@Injectable()
export class Tunnels implements OnModuleDestroy {
  constructor(@Inject(Database) private readonly db: Database) {}
  private readonly sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 1024 * 1024,
    perMessageDeflate: false,
  })
  private readonly pending = new Map<
    string,
    { hash: string; expires: number; grant: Grant; timer: NodeJS.Timeout }
  >()
  private readonly opening = new Set<string>()

  async issue(grant: Grant) {
    const row = await authorized(this.db, grant)
    if (!row || row.name !== grant.source.name || row.cardUrl !== grant.source.cardUrl)
      throw denied()
    if (this.opening.has(grant.id) || live.has(grant.id))
      throw new ConflictException('已有 Connector 在连接')
    const ticket = 'sht_' + randomBytes(32).toString('base64url')
    const ttl = 30000
    clearTimeout(this.pending.get(grant.id)?.timer)
    const timer = setTimeout(() => this.pending.delete(grant.id), ttl).unref()
    this.pending.set(grant.id, { hash: digest(ticket), expires: Date.now() + ttl, grant, timer })
    return { ticket }
  }

  listen(server: Server) {
    server.on('upgrade', (request, socket, head) => {
      const id = /^\/api\/connectors\/([a-f0-9-]{36})\/tunnel$/.exec(request.url ?? '')?.[1]
      const ticket = /^Bearer (sht_[\w-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
      const pending = id ? this.pending.get(id) : null
      if (
        !id ||
        !ticket ||
        request.headersDistinct.authorization?.length !== 1 ||
        request.headers.cookie ||
        request.headers.origin ||
        !pending ||
        pending.hash !== digest(ticket) ||
        pending.expires <= Date.now()
      ) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        return
      }
      this.pending.delete(id)
      clearTimeout(pending.timer)
      this.sockets.handleUpgrade(request, socket, head, (ws) => {
        this.opening.add(id)
        void this.publish(pending.grant, ws)
          .catch((error) => {
            ws.close(error instanceof ForbiddenException ? 1008 : 1011, 'unavailable')
          })
          .finally(() => this.opening.delete(id))
      })
    })
  }

  onModuleDestroy() {
    for (const { timer } of this.pending.values()) clearTimeout(timer)
    this.pending.clear()
    for (const socket of this.sockets.clients) socket.terminate()
    this.sockets.close()
  }

  private async publish({ source, rpcUrl, ...scope }: Grant, socket: WebSocket) {
    const { id, spaceId } = scope
    const wire = new TunnelWire(socket)
    const signal = AbortSignal.timeout(12000)
    if (!(await authorized(this.db, scope))) throw denied()
    const raw = await wire.card(signal)
    const actual = connectorSource(source.cardUrl, rpcUrl, raw)
    if (!isDeepStrictEqual(actual.card, source.card)) throw denied()
    await wire.check(false, signal)
    const syncedAt = await writeSpace(this.db, spaceId, async (tx) => {
      const row = await authorized(tx, scope)
      if (
        !row ||
        row.name !== source.name ||
        row.cardUrl !== source.cardUrl ||
        socket.readyState !== WebSocket.OPEN
      )
        throw denied()
      if (row.syncedAt && isDeepStrictEqual(row.card, actual.card)) {
        await recordCard(tx, id, row)
        return row.syncedAt
      }
      const { syncedAt } = await tx.agent.update({
        where: { id },
        data: {
          ...actual,
          syncedAt: new Date(),
          inputForms: supplements(actual.card as Card, row.inputForms) as Prisma.InputJsonArray,
        },
        select: { syncedAt: true },
      })
      await recordCard(tx, id, row)
      return syncedAt!
    })
    await wire.check(true, signal)
    if (socket.readyState !== WebSocket.OPEN) return
    clearCircuit(id)
    const link = { db: this.db, wire, revision: syncedAt.getTime(), scope, checkedAt: new Date() }
    live.set(id, link)
    let pong = true
    socket.on('pong', () => {
      pong = true
    })
    const timer = setInterval(() => {
      if (!pong || socket.readyState !== WebSocket.OPEN) {
        socket.terminate()
        return
      }
      pong = false
      socket.ping()
      void authorized(this.db, scope).then(
        (row) => {
          if (!row || row.syncedAt?.getTime() !== link.revision) socket.close(1008, 'authorization')
        },
        () => socket.terminate(),
      )
    }, heartbeat).unref()
    socket.once('close', () => {
      clearInterval(timer)
      if (live.get(id) === link) live.delete(id)
    })
  }
}
