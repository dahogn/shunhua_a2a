import { spawnSync } from 'node:child_process'
import { identity } from './identity.js'
import { once } from 'node:events'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import type { TLSSocket } from 'node:tls'
import { Task } from '@a2a-js/sdk'
import { A2AService, type grpcService } from '@a2a-js/sdk/server/grpc'
import * as grpc from '@grpc/grpc-js'
import { expect, onTestFinished, test, vi } from 'vitest'
import { connect } from '../src/download.js'
import { closeGrpcConnections, grpcResult } from '../src/grpc.js'
import { closeHttpConnections } from '../src/http-pool.js'

test.skipIf(spawnSync('openssl', ['version'], { windowsHide: true }).status !== 0)(
  'HTTP 和 gRPC 建立双向 TLS，证书轮换时隔离连接，拒绝未授权证书',
  async () => {
    const server = identity('mtls.test')
    const clientA = identity('client-a')
    const clientB = identity('client-b')
    const ca = clientA.cert + clientB.cert
    const authA = { tls: { ...clientA, ca: server.cert } }
    const authB = { tls: { ...clientB, ca: server.cert } }
    const pool = { key: 'same-target', idleMs: 12000 }
    const http = createServer(
      { ...server, ca, requestCert: true, rejectUnauthorized: true },
      (req, res) => {
        const peer = (req.socket as TLSSocket).getPeerCertificate()
        res.end(peer.subject.CN)
      },
    ).listen(0, '127.0.0.1')
    const rpc = new grpc.Server()
    onTestFinished(() => {
      vi.unstubAllEnvs()
      closeGrpcConnections()
      closeHttpConnections()
      http.close()
      http.closeAllConnections()
      rpc.forceShutdown()
    })
    await once(http, 'listening')
    const service = new URL('https://mtls.test:' + (http.address() as AddressInfo).port)
    vi.stubEnv('TRUSTED_AGENT_RPC_URLS', service.href)
    vi.stubEnv('TRUSTED_AGENT_LOOPBACK_HOSTS', 'mtls.test')
    const query = async (auth?: typeof authA) =>
      text(await connect(service, AbortSignal.timeout(4000), { pool, auth, body: '{}' }))
    expect(await query(authA)).toBe('client-a')
    expect(await query(authB)).toBe('client-b')
    await expect(query()).rejects.toThrow()
    await expect(query({ tls: { ...clientA, ca: clientA.cert } })).rejects.toThrow()

    const peers: string[] = []
    rpc.addService(A2AService, {
      getTask(call, done) {
        peers.push(call.getPeer())
        if (call.metadata.get('x-api-key')[0] !== 'rpc-test') {
          done({ code: grpc.status.PERMISSION_DENIED })
          return
        }
        done(
          null,
          Task.fromJSON({
            id: call.request.id,
            contextId: 'context',
            status: { state: 'TASK_STATE_WORKING' },
          }),
        )
      },
    } satisfies Partial<ReturnType<typeof grpcService>>)
    const credentials = grpc.ServerCredentials.createSsl(
      Buffer.from(ca),
      [
        {
          cert_chain: Buffer.from(server.cert),
          private_key: Buffer.from(server.key),
        },
      ],
      true,
    )
    const port = await new Promise<number>((resolve, reject) =>
      rpc.bindAsync('127.0.0.1:0', credentials, (error, port) =>
        error ? reject(error) : resolve(port),
      ),
    )
    const endpoint = new URL('https://mtls.test:' + port)
    vi.stubEnv('TRUSTED_AGENT_RPC_URLS', endpoint.href)
    const get = (auth?: typeof authA, key = 'rpc-test') =>
      grpcResult(
        endpoint,
        'GetTask',
        { id: 'task' },
        {
          pool,
          auth: { ...auth, headers: { 'X-API-Key': key } },
          signal: AbortSignal.timeout(4000),
        },
      )
    await expect(get(authA)).resolves.toMatchObject({ id: 'task' })
    await expect(get(authA, 'denied')).rejects.toMatchObject({ reason: 'UPSTREAM_DENIED' })
    await expect(get(authB)).resolves.toMatchObject({ id: 'task' })
    await expect(get()).rejects.toThrow()
    expect(peers).toHaveLength(3)
    expect(peers[0]).toBe(peers[1])
    expect(peers[0]).not.toBe(peers[2])
  },
  20000,
)
