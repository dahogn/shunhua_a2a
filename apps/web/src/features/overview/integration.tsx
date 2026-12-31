import { docsUrl, useT } from '@/i18n'
import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { CopyButton } from '@/components/copy-button'
import { cardCommand, catalogCommand, sendCommand } from '../gateway-commands'

const examples = [
  {
    title: '查询目录',
    description:
      '从「开发者设置」获取空间目录地址 SHU_CATALOG，并将同一空间的调用密钥设为 SHU_KEY。返回列表包含各服务的 gatewayCardUrl。',
    guide: 'reference/catalog/',
    code: catalogCommand(),
  },
  {
    title: '读取卡片',
    description:
      '将选中服务的 gatewayCardUrl 存入 SHU_CARD_URL。读取 Agent Card，确认支持的输入格式、流式能力和网关地址。',
    guide: 'reference/catalog/#读取网关卡片',
    code: cardCommand,
  },
  {
    title: '发送消息',
    description:
      '在 supportedInterfaces 中选取 protocolBinding 为 JSONRPC 的接口，将它的 url 存入 SHU_ENDPOINT。在 Bash 中向支持文本输入的服务发送一条新消息。',
    guide: 'reference/gateway/#普通消息',
    code: null,
  },
] as const

export function Integration() {
  const t = useT()
  const [selected, select] = useState(0)
  const example = examples[selected]
  const code = example.code ?? sendCommand(t('你好'))
  return (
    <section id="start" className="sh-section">
      <h2>{t('通过网关调用服务')}</h2>
      <p>
        {t(
          '网关支持 A2A 1.0 JSON-RPC、HTTP+JSON 和 gRPC。以下示例使用 JSON-RPC，读卡和调用使用同一份空间凭证。',
        )}
      </p>
      <div className="sh-integration">
        <div>
          <div className="sh-choices">
            {examples.map(({ title }, index) => (
              <button key={title} aria-pressed={selected === index} onClick={() => select(index)}>
                {t(title)}
              </button>
            ))}
          </div>
          <p>{t(example.description)}</p>
          <p>{t('仅向已核对的网关地址发送凭证。消息正文对获授权成员可见，调用可能产生费用。')}</p>
          <a
            href={docsUrl(
              example.guide === 'reference/catalog/' ? example.guide : t(example.guide),
            )}
          >
            {t('{{title}}指南', { title: t(example.title) })}
            <ArrowUpRight size={16} />
          </a>
        </div>
        <div className="sh-terminal">
          <div>
            cURL · Bash
            <CopyButton key={selected} label={t('命令')} value={code} />
          </div>
          <pre tabIndex={0}>
            <code>{code}</code>
          </pre>
        </div>
      </div>
    </section>
  )
}
