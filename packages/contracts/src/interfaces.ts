import { z } from 'zod/mini'

// 报错时只需要协议版本与绑定，过滤掉地址和租户。
export const interfaceVersions = z.array(
  z.object({
    protocolVersion: z.string(),
    protocolBinding: z.string(),
  }),
)

export function incompatibleInterfaces(items: z.infer<typeof interfaceVersions>, english: boolean) {
  const offered = [
    ...new Set(
      items.map(({ protocolVersion, protocolBinding }) => {
        const version = english && protocolVersion === '未声明' ? 'Unspecified' : protocolVersion
        return version + ' ' + protocolBinding
      }),
    ),
  ]
  return english
    ? 'The card declares ' +
        offered.join(', ') +
        '. Use A2A 1.0 JSON-RPC, HTTP+JSON, gRPC or 0.3 JSON-RPC without a tenant.'
    : '卡片声明了 ' +
        offered.join('、') +
        '，需要 A2A 1.0 JSON-RPC、HTTP+JSON、gRPC 或 0.3（无租户）JSON-RPC 接口。'
}
