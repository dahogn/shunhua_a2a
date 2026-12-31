import { randomUUID } from 'node:crypto'
import { cardUrl, origin, type Role } from '../../lab/roles.ts'

export const previewUrl = 'http://127.0.0.1:5192/card'
export const authCard = 'http://127.0.0.1:5193/card'
export const authRpc = 'http://127.0.0.1:5193/rpc'
// 网关会巡检数据库中的已注册服务。每次运行仅放行本次受保护服务的精确地址。
const run = (process.env.SHUNHUA_CARD_FIXTURE ??= randomUUID())
const protectedOrigin = 'http://127.0.0.1:5194/' + encodeURIComponent(run)
export const protectedCard = protectedOrigin + '/card'
export const extendedRpc = protectedOrigin + '/discovery'
export const businessRpc = protectedOrigin + '/rpc'
export const mediaCard = 'http://127.0.0.1:5195/card'
export const mediaRpc = 'http://127.0.0.1:5195/rpc'
export const legacyCard = 'http://127.0.0.1:5197/card'
export const legacyRpc = 'http://127.0.0.1:5197/rpc'

// 临时注册使用独立的无效令牌，验证拒绝路径且不会触发科研推理。
export function rejectedServer(role: Role) {
  return {
    cardUrl: cardUrl(role),
    upstream: { mode: 'bearer', url: origin(role) + '/rpc', token: randomUUID() },
  }
}
