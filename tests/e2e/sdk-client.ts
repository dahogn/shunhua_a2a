import {
  ClientFactory,
  DefaultAgentCardResolver,
  JsonRpcTransportFactory,
  RestTransportFactory,
} from '@a2a-js/sdk/client'

export function sdkClient(
  url: string,
  token: string,
  rest = false,
  check?: (response: Response, body: string) => Promise<void>,
) {
  const fetchImpl: typeof fetch = async (input, init) => {
    const dest = new URL(input instanceof Request ? input.url : input)
    if (dest.origin !== new URL(url).origin) throw new Error('凭证接收地址不匹配')
    const headers = new Headers(init?.headers)
    headers.set('Authorization', 'Bearer ' + token)
    const response = await fetch(dest, { ...init, headers, redirect: 'error' })
    if (check && typeof init?.body === 'string') await check(response, init.body)
    return response
  }
  const Transport = rest ? RestTransportFactory : JsonRpcTransportFactory
  return new ClientFactory({
    cardResolver: new DefaultAgentCardResolver({ fetchImpl }),
    transports: [new Transport({ fetchImpl })],
  }).createFromUrl(url)
}
