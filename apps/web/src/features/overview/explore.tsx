import { docsUrl, locale, useT } from '@/i18n'
import { useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, Plus, X, ZoomIn } from 'lucide-react'
import { Brand } from '@/components/brand'
import { Integration } from './integration'
import { Research } from './research'
import catalog from './directory.png'
import access from './access.png'
import chat from './conversation.png'
import canvas from './network.png'
import accessEn from './access.en.png'
import chatEn from './conversation.en.png'
import './explore.css'

const features = [
  {
    name: '智能体目录',
    description:
      '按技能和标签找到同事分享的智能体，在线试用，再将它接入自己的程序。也可以把你开发的服务发布到空间。',
    guide: 'platform/discover',
    more: '了解空间目录',
    image: { 'zh-CN': catalog, en: '/docs/en/raw/assets/directory.png' },
    alt: '运营协作组按负责人、可试用范围和技能标签查找智能体',
  },
  {
    name: '统一网关',
    description:
      '客户端通过网关地址访问服务。网关逐次校验身份和空间权限，再按服务配置访问上游。服务负责人可以单独管理上游凭证。',
    guide: 'platform/identity',
    more: '配置调用身份',
    image: { 'zh-CN': access, en: accessEn },
    alt: '用 cURL 通过网关向待办清单助手发送消息的示例',
  },
  {
    name: '调用拓扑',
    description:
      '选择时间范围，查看经过空间网关的调用关系。点击节点或连线，逐条核对请求、响应和调用结果。',
    guide: 'platform/observe',
    more: '查看调用记录',
    image: { 'zh-CN': canvas, en: '/docs/en/raw/assets/topology.png' },
    alt: '调用拓扑展示科研空间中的调用方向、总次数和异常次数',
  },
  {
    name: '在线体验',
    description:
      '在浏览器中用个人身份发送文本、结构化数据或附件。对照服务返回的结果和 A2A 协议报文，检查流式响应和任务进度。',
    guide: 'quickstart',
    more: '发送第一条消息',
    image: { 'zh-CN': chat, en: chatEn },
    alt: '报告助手展示两条执行进度和一份可下载的研究简报，内含关键发现和评审意见',
  },
] as const

function Features() {
  const t = useT()
  const [active, select] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const current = features[active]
  const preview = current.image[locale()]
  return (
    <section id="features" className="sh-section">
      <h2>{t('让团队复用彼此的智能体')}</h2>
      <p>{t('每个空间有独立的目录、访问权限和调用记录。')}</p>
      <div className="sh-showcase">
        <div>
          {features.map(({ name, description, guide, more }, index) => (
            <div key={name} className="sh-feature">
              <h3>
                <button
                  aria-expanded={active === index}
                  aria-disabled={active === index}
                  aria-controls={'feature-' + index}
                  onClick={() => select(index)}
                >
                  {t(name)}
                  {active !== index && <Plus size={18} />}
                </button>
              </h3>
              <div id={'feature-' + index} hidden={active !== index}>
                <p>{t(description)}</p>
                <a href={docsUrl(guide + '/')}>
                  {t(more)}
                  <ArrowRight size={15} />
                </a>
              </div>
            </div>
          ))}
        </div>
        <button
          className="sh-preview"
          aria-label={t('放大{{name}}界面示例', { name: t(current.name) })}
          onClick={() => dialog.current?.showModal()}
        >
          <img loading="lazy" key={preview} src={preview} alt={t(current.alt)} />
          <ZoomIn size={34} />
        </button>
      </div>
      <dialog
        className="sh-zoom"
        ref={dialog}
        aria-label={t('{{name}}界面示例', { name: t(current.name) })}
      >
        <div>
          {t(current.name)}
          {t(' · 界面示例')}{' '}
          <button aria-label={t('关闭示例')} onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
        </div>
        <figure>
          <img src={preview} alt={t(current.alt)} loading="lazy" />
        </figure>
      </dialog>
    </section>
  )
}

const guides = [
  ['快速开始', '在浏览器中发送消息，找到对应的调用记录。', 'quickstart'],
  ['接入智能体', '根据程序的 A2A 能力，接入服务或配置调用身份。', 'guides/existing-agents'],
  ['开发或适配 A2A', '沿用项目的语言和框架，为已有智能体补齐 A2A 能力。', 'guides/adapt'],
  ['API 参考', '查阅消息格式、任务操作和错误处理。', 'reference/gateway'],
] as const

function GuideArt({ index }: { index: number }) {
  const count = index === 3 ? 32 : 23
  return (
    <svg
      aria-hidden="true"
      viewBox="-125 -100 250 200"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
    >
      {Array.from({ length: count }, (_, i) => {
        if (index === 0)
          return <ellipse key={i} rx="91" ry={12 + i * 3.5} transform={`rotate(${i * 5 - 50})`} />
        if (index === 1)
          return (
            <ellipse
              key={i}
              rx="34"
              ry="62"
              cx={i * 5 - 55}
              transform={`rotate(-30) rotate(${i * 4} ${i * 5 - 55} 0)`}
            />
          )
        if (index === 3)
          return (
            <ellipse
              key={i}
              cx="57"
              rx="32"
              ry="52"
              transform={`rotate(-24) scale(1 .78) rotate(${(i * 360) / count}) rotate(32 57 0)`}
            />
          )
        return (
          <rect
            key={i}
            x="-57"
            y="-57"
            width="114"
            height="114"
            rx="12"
            transform={`translate(0 ${i * 3 - 34}) scale(1 .58) rotate(${i * 2 + 24})`}
          />
        )
      })}
    </svg>
  )
}

export function Explore({ start }: { start: string }) {
  const t = useT()
  return (
    <>
      <Features />
      <Integration />
      <Research />
      <section className="sh-section">
        <h2>{t('开始使用 Shunhua')}</h2>
        <div className="sh-guides">
          {guides.map(([label, description, guide], index) => (
            <a href={docsUrl(guide + '/')} key={guide}>
              <h3>
                {t(label)}
                <ArrowUpRight size={20} />
              </h3>
              <p>{t(description)}</p>
              <GuideArt index={index} />
            </a>
          ))}
        </div>
        <a className="sh-pill sh-outline" href={docsUrl()}>
          {t('浏览全部文档')}
          <ArrowRight size={16} />
        </a>
      </section>
      <section className="sh-invite">
        <h2>{t('和团队分享你的智能体')}</h2>
        <a className="sh-pill" href={start}>
          {start === '/register'
            ? t('创建账号')
            : start === '/login'
              ? t('登录工作空间')
              : t('进入工作空间')}{' '}
          <ArrowRight size={17} />
        </a>
      </section>
    </>
  )
}

export function Footer() {
  const t = useT()
  return (
    <footer className="sh-footer">
      <Brand />
      <div>
        <h3>{t('产品')}</h3>
        <a href="#gateway">{t('工作原理')}</a>
        <a href="#features">{t('核心功能')}</a>
        <a href="#research">{t('应用案例')}</a>
        <a href="/workspace">{t('工作空间')}</a>
      </div>
      <div>
        <h3>{t('资源')}</h3>
        <a href={docsUrl()}>{t('文档中心')}</a>
        <a href={docsUrl('quickstart/')}>{t('快速开始')}</a>
        <a href="/status">{t('服务状态')}</a>
      </div>
      <div>
        <h3>{t('开发者')}</h3>
        <a href={docsUrl('guides/build-client/')}>{t('编写客户端')}</a>
        <a href={docsUrl('guides/build-server/')}>{t('提供 A2A 服务')}</a>
        <a href={docsUrl('guides/ai-integration/')}>{t('AI 辅助接入')}</a>
        <a href={locale() === 'en' ? docsUrl('llms.txt') : '/llms.txt'}>{t('AI 文档索引')}</a>
      </div>
      <small>© {new Date().getFullYear()} Shunhua</small>
    </footer>
  )
}
