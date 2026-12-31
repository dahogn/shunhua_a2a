import http from 'node:http'
import https from 'node:https'
import { createHash } from 'node:crypto'
import type { LookupAddress } from 'node:dns'
import type { PoolScope, TransportAuth } from './transport.js'

// 证书、私钥、信任根任一变化都必须重新握手。池键不含原始 PEM。
export function tlsScope(tls?: TransportAuth['tls']) {
  if (!tls) return
  return createHash('sha256')
    .update(JSON.stringify([tls.cert, tls.key, tls.ca]))
    .digest('hex')
}

// 每个池只连一个服务版本、一个接口和同一组已核准的 IP。
// 交由 Node 管理 keep-alive、服务端超时提示和失效 socket，满额时退回单次连接。
const pools = new Map<string, http.Agent>()

export function httpPool(
  url: URL,
  addresses: LookupAddress[],
  scope?: PoolScope,
  tls?: TransportAuth['tls'],
) {
  if (!scope?.idleMs) return
  const key = JSON.stringify([
    scope.key,
    scope.idleMs,
    url.href,
    addresses.map((a) => a.address),
    tlsScope(tls),
  ])
  let agent = pools.get(key)
  if (!agent) {
    if (pools.size >= 128) return
    const Agent = url.protocol === 'https:' ? https.Agent : http.Agent
    agent = new Agent({ keepAlive: true, maxFreeSockets: 4, timeout: scope.idleMs })
    pools.set(key, agent)
  }
  const release = () => {
    if (
      pools.get(key) === agent &&
      !Object.keys(agent.sockets).length &&
      !Object.keys(agent.freeSockets).length
    )
      pools.delete(key)
  }
  return { agent, release }
}

export function closeHttpConnections() {
  for (const agent of pools.values()) agent.destroy()
  pools.clear()
}
