import { docsUrl, useT } from '@/i18n'
import { ArrowRight, Pause, Play, Server, SquareTerminal } from 'lucide-react'
import { BrandMark } from '@/components/brand'
import { useDemoPlayback } from './use-demo-playback'
import './gateway-flow.css'

const phases = [
  {
    name: '发现服务',
    detail:
      '客户端按开发者设定的逻辑选择目标。它可以查询空间目录获取网关卡片，也可以直接读取已知地址的卡片。',
    guide: 'platform/discover',
    route: 'GET /spaces/{spaceId}/agents',
  },
  {
    name: '校验身份',
    detail: '客户端向卡片中的地址发送消息。网关核验调用凭证、空间归属和目标服务的启用状态。',
    guide: 'platform/identity',
    route: 'POST /spaces/{spaceId}/agents/{agentId}/',
  },
  {
    name: '转发请求',
    detail:
      '网关使用服务负责人配置的上游认证方式转发请求。目标服务由开发者部署，负责处理消息和执行任务。',
    guide: 'reference/gateway',
    route: 'A2A · SendMessage',
  },
  {
    name: '返回结果',
    detail:
      '网关将服务返回的消息或任务交给客户端。获授权成员可以在调用记录中核对请求、响应和耗时。',
    guide: 'platform/observe',
    route: 'A2A · Message / Task',
  },
] as const

function Connection({ active, reverse }: { active: boolean; reverse: boolean }) {
  return (
    <div className="sh-wire" aria-hidden="true" data-active={active} data-reverse={reverse}>
      {active && <i />}
    </div>
  )
}

export function GatewayFlow() {
  const t = useT()
  const { frame, index: phase, playing, seek, toggle } = useDemoPlayback(phases.length)
  const Toggle = playing ? Pause : Play
  const { name, detail, guide, route } = phases[phase]
  const returning = phase === 3
  return (
    <section id="gateway" aria-label={t('网关工作原理')} ref={frame}>
      <div className="sh-diagram" data-playing={playing}>
        <h2>{t('一次 A2A 调用如何经过网关？')}</h2>
        <div className="sh-path" key={phase}>
          <div>
            <SquareTerminal />
            A2A Client<small>{t('应用或智能体')}</small>
          </div>
          <Connection active={phase !== 2} reverse={returning} />
          <div className="sh-hub">
            <BrandMark />
            Shunhua<small>{t('空间网关')}</small>
          </div>
          <Connection active={phase >= 2} reverse={returning} />
          <div>
            <Server />
            A2A Server<small>{t('目标服务')}</small>
          </div>
        </div>
        <code>{route}</code>
        <button
          className="sh-flow-toggle"
          aria-label={playing ? t('暂停网关演示') : t('播放网关演示')}
          onClick={toggle}
        >
          <Toggle size={15} fill="currentColor" />
        </button>
      </div>
      <div className="sh-steps">
        {phases.map(({ name }, index) => (
          <button key={name} aria-pressed={phase === index} onClick={() => seek(index)}>
            <span>0{index + 1}</span>
            {t(name)}
          </button>
        ))}
      </div>
      <div className="sh-explain" aria-live={playing ? 'off' : 'polite'}>
        <p>{t(detail)}</p>
        <a href={docsUrl(guide + '/')} aria-label={t(name) + t('相关文档')}>
          {t('相关文档 ')}
          <ArrowRight size={16} />
        </a>
      </div>
    </section>
  )
}
