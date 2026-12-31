import { connect, type ClientHttp2Session, type OutgoingHttpHeaders } from 'node:http2'
import type { IncomingHttpHeaders } from 'node:http'
import { PassThrough, pipeline, type Readable } from 'node:stream'
import { createWebSocketStream, type WebSocket } from 'ws'
import { GatewayError, httpFailure } from './diagnostics.js'

export type WireResponse = Readable & {
  statusCode?: number
  headers: IncomingHttpHeaders
  verifyEnd?: () => void
}

type Operation =
  | { method: 'GET'; path: '/card' }
  | { method: 'OPTIONS'; path: '/rpc' }
  | { method: 'POST'; path: '/ready' }
  | {
      method: 'POST'
      path: '/rpc'
      body: string
      stream?: boolean
      traceparent: string
      extensions?: string
      invocationLink?: string
      connected: () => void
    }

const unavailable = () => new GatewayError('CONNECTION')

// WebSocket 只承载这一条 HTTP/2 会话。每次调用独占 stream，取消和流控由 HTTP/2 负责。
export class TunnelWire {
  private readonly session: ClientHttp2Session
  constructor(readonly socket: WebSocket) {
    const transport = createWebSocketStream(socket)
    this.session = connect('http://shunhua', {
      createConnection: () => transport,
      settings: { enablePush: false, maxHeaderListSize: 32 * 1024 },
      maxHeaderListPairs: 48,
    })
    const drop = () => socket.terminate()
    transport.on('error', drop)
    this.session.on('error', drop)
    this.session.once('goaway', drop)
    this.session.once('close', drop)
    socket.on('error', drop)
    socket.once('close', () => this.session.destroy())
  }

  async request(op: Operation, signal: AbortSignal): Promise<WireResponse> {
    signal.throwIfAborted()
    if (this.session.closed || this.session.destroyed) throw unavailable()
    const headers: OutgoingHttpHeaders = {
      ':method': op.method,
      ':path': op.path,
      ':authority': 'shunhua',
      'a2a-version': '1.0',
      accept: 'application/json',
    }
    if ('body' in op) {
      headers['content-type'] = 'application/json'
      if (op.stream) headers.accept = 'text/event-stream'
      if (op.extensions) headers['a2a-extensions'] = op.extensions
      if (op.invocationLink) headers['x-shunhua-invocation-link'] = op.invocationLink
      headers.traceparent = op.traceparent
    }
    return new Promise((resolve, reject) => {
      const req = this.session.request(headers, { signal, endStream: false })
      const fail = () => reject(signal.aborted ? signal.reason : unavailable())
      req.on('error', fail)
      req.once('close', fail)
      req.once('response', (res) => {
        const code = res[':status']
        const failure = res['x-shunhua-local-error']
        if (failure) {
          if (failure === 'changed') this.socket.close(1008, 'changed')
          req.destroy()
          reject(
            new GatewayError(
              failure === 'timeout'
                ? 'TIMEOUT'
                : failure === 'connection'
                  ? 'CONNECTION'
                  : 'PROTOCOL',
            ),
          )
          return
        }
        // HTTP/2 的 closed 可能早于正文读完。响应头到达即接管流，避免下游
        // toWeb 在同批收到 END_STREAM 时把尚未读取的正文当成提前断开。
        const body = new PassThrough()
        pipeline(req, body, () => {
          // pipeline 会同时销毁两端。错误由读取正文的一侧处理。
        })
        resolve(
          Object.assign(body, {
            statusCode: code,
            // WebSocket 消失时 Node 也可能为尚未收到 END_STREAM 的请求发出 end。
            verifyEnd: () => {
              if (
                req.aborted ||
                req.rstCode ||
                this.session.destroyed ||
                this.socket.readyState !== 1
              )
                throw unavailable()
            },
            headers: {
              'content-type': res['content-type'],
              'a2a-extensions': res['a2a-extensions'],
            },
          }),
        )
      })
      if ('body' in op) op.connected()
      req.end('body' in op ? op.body : undefined)
    })
  }

  async card(signal: AbortSignal) {
    const response = await this.request({ method: 'GET', path: '/card' }, signal)
    const chunks: Buffer[] = []
    let size = 0
    try {
      if (response.statusCode !== 200) throw new GatewayError(httpFailure(response.statusCode))
      for await (const chunk of response) {
        size += chunk.length
        if (size > 512 * 1024) throw new GatewayError('PROTOCOL')
        chunks.push(chunk)
      }
      response.verifyEnd?.()
      return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    } finally {
      response.destroy()
    }
  }

  async check(ready: boolean, signal: AbortSignal) {
    const response = await this.request(
      ready ? { method: 'POST', path: '/ready' } : { method: 'OPTIONS', path: '/rpc' },
      signal,
    )
    response.destroy()
    const status = response.statusCode ?? 0
    if (
      ready
        ? status !== 204
        : !([401, 403, 405, 501].includes(status) || (status >= 200 && status < 300))
    )
      throw new GatewayError(httpFailure(status))
  }
}
