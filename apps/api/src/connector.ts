import { BadRequestException } from '@nestjs/common'
import { parseCard, previewCard, service } from '@shunhua/a2a'
import { z } from 'zod'
import type { Prisma } from './generated/prisma/client.js'

export const registration = z.strictObject({
  proof: z.string().regex(/^shc_[\w-]{43}$/),
  cardUrl: z.string().max(2048),
  rpcUrl: z.string().max(2048),
  card: z.object({}).loose(),
})

export const binding = registration.extend({ client: z.literal(true).optional() })

const invalid = () => new BadRequestException('请检查回环地址、卡片和首个 A2A 1.0 JSON-RPC 接口')
const wellKnown = '/.well-known/agent-card.json'

// 只接受 Connector 能原样执行的地址。保留显式端口，不让 URL 解析器归一化转义或点段。
function local(value: string) {
  const match =
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):([1-9]\d{0,4})(\/[a-zA-Z0-9._~/-]*)$/.exec(value)
  if (!match || Number(match[2]) > 65535) throw invalid()
  const [, host, port, path] = match
  if (path.includes('//') || path.split('/').some((part) => part === '.' || part === '..'))
    throw invalid()
  return {
    address: (host === 'localhost' ? '127.0.0.1' : host) + ':' + port,
    path,
    tls: value.startsWith('https:'),
  }
}

export function connectorSource(cardUrl: string, rpcUrl: string, source: string) {
  const discovery = local(cardUrl)
  const rpc = local(rpcUrl)
  if (
    discovery.address !== rpc.address ||
    discovery.tls !== rpc.tls ||
    discovery.path !== wellKnown ||
    rpc.path.replace(/\/$/, '') === wellKnown
  )
    throw invalid()
  try {
    if (Buffer.byteLength(source) > 512 * 1024) throw invalid()
    const { card, search } = parseCard(source)
    if (
      /shl_[a-z0-9+/]{40}|\bbearer\s+\S+|\bauthorization\s*:\s*basic\s+\S+|\bbasic\s+[a-z0-9+/]{16,}/i.test(
        JSON.stringify(card),
      )
    )
      throw invalid()
    const preview = previewCard(card)
    const endpoint = service(card)
    if (
      preview.reason ||
      !preview.anonymous ||
      preview.selectedIndex !== 0 ||
      card.supportedInterfaces[0]?.url !== rpcUrl ||
      endpoint.url !== rpcUrl ||
      endpoint.protocolBinding !== 'JSONRPC' ||
      endpoint.protocolVersion !== '1.0'
    )
      throw invalid()
    return {
      cardUrl,
      name: card.name,
      description: card.description,
      search,
      card: card as Prisma.InputJsonObject,
    }
  } catch {
    throw invalid()
  }
}
