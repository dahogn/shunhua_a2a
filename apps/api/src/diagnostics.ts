import { CardError, codes, RpcError } from '@shunhua/a2a'
import { diagnostics, type Failure } from '@shunhua/contracts'

export class GatewayError extends RpcError {
  constructor(
    readonly failure: Failure,
    code: number = codes.INVALID_AGENT_RESPONSE,
  ) {
    super(code, diagnostics[failure])
  }
}

export function httpFailure(status?: number): Failure {
  if (status === 401) return 'AUTH'
  if (status === 403) return 'UPSTREAM_DENIED'
  if (status === 408 || status === 504) return 'TIMEOUT'
  return 'HTTP'
}

export function classify(error: unknown): Failure {
  if (error instanceof GatewayError) return error.failure
  if (error instanceof RpcError)
    return error.code === codes.INVALID_AGENT_RESPONSE ? 'PROTOCOL' : 'REQUEST'
  if (error instanceof CardError && !error.cause) return error.reason
  if (error instanceof AggregateError && error.errors.length) return classify(error.errors[0])
  if (error instanceof Error && error.cause) return classify(error.cause)
  const { code = '', name } = (error ?? {}) as NodeJS.ErrnoException
  if (name === 'TimeoutError' || /^(ETIMEDOUT|ESOCKETTIMEDOUT)$/.test(code)) return 'TIMEOUT'
  if (/^(ENOTFOUND|EAI_|ENODATA)/.test(code)) return 'DNS'
  if (
    /^(ECONN|ENET|EHOST|EPIPE|EADDR|ERR_HTTP2_(?:STREAM|SESSION)|ERR_STREAM_PREMATURE_CLOSE)/.test(
      code,
    )
  )
    return 'CONNECTION'
  if (/CERT|TLS|SSL|SELF_SIGNED|ISSUER/.test(code)) return 'TLS'
  return 'PROTOCOL'
}
