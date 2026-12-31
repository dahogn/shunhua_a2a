import { docsUrl, locale, useT } from '@/i18n'
import type { ToggleEvent } from 'react'
import { ArrowUpRight, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DetailsSummary } from '@/components/ui/details-summary'
import { Snippet } from './access-fields'

const guideLink =
  'flex items-center justify-between gap-2 border-b py-3 font-medium text-link hover:underline'

function showGuide({ currentTarget }: ToggleEvent<HTMLDetailsElement>) {
  if (currentTarget.open) currentTarget.scrollIntoView({ block: 'start' })
}

export function Starter({
  connect,
  ready,
}: {
  connect: (local: boolean) => void
  ready: () => void
}) {
  const t = useT()
  const site = window.location.origin
  const task = [
    t('请先检查当前项目已有的 A2A 能力，确认我需要提供服务、发起调用，还是两者都需要。'),
    t('阅读 {{guide}} 和 {{tasks}}，沿用项目语言、框架和业务逻辑，优先使用对应的官方 SDK。', {
      guide: site + docsUrl('raw/guides/choose.md'),
      tasks: site + docsUrl('raw/guides/ai-integration.md'),
    }),
    t(
      '仅实现缺少的能力。Server 提供 Agent Card 并处理 A2A 消息。Client 读取网关卡片，发送请求并处理消息或任务。',
    ),
    t(
      '用公开样例在本机验证每个方向，提供可复现的命令、结果和接入步骤。按网关可达性说明直接接入或 Connector 的用法。',
    ),
    t('通过环境变量配置密钥。不要读取、输出或提交真实凭证，不要自动发布。'),
  ].join('\n')
  const guides = [
    {
      title: t('提供服务 · Server'),
      body: t('用 Agent Card 描述技能和接口，接收 A2A 消息，调用业务函数并返回结果。'),
      link: t('开发 A2A Server'),
      path: 'guides/build-server/',
    },
    {
      title: t('发起调用 · Client'),
      body: t('读取目标卡片，发送 A2A 请求，处理回复或跟踪任务。'),
      link: t('开发 A2A Client'),
      path: 'guides/build-client/',
    },
  ]
  return (
    <div className="min-h-0 overflow-y-auto overscroll-contain px-6 pb-4 leading-5">
      {guides.map(({ title, body, link, path }) => (
        <section key={path} className="border-b py-4">
          <div className="flex items-center justify-between gap-3">
            <h3 tabIndex={-1} className="font-semibold">
              {title}
            </h3>
            <a
              href={docsUrl(path)}
              target="_blank"
              rel="noopener"
              className="text-link hover:underline"
            >
              {link} <ArrowUpRight aria-hidden className="inline size-3.5" />
            </a>
          </div>
          <p className="mt-1.5 text-muted-foreground">{body}</p>
        </section>
      ))}
      <a href={docsUrl('guides/adapt/')} className={guideLink} target="_blank" rel="noopener">
        {t('为已有智能体适配 A2A')} <ArrowUpRight aria-hidden className="size-4 shrink-0" />
      </a>
      <details name="development" onToggle={showGuide} className="border-b open:pb-3">
        <DetailsSummary className="py-3">{t('交给 Codex 等编程助手')}</DetailsSummary>
        <Snippet label={t('开发任务')} code={task} prose />
        <a
          href={docsUrl('guides/ai-integration/')}
          target="_blank"
          rel="noopener"
          className="mt-3 inline-flex items-center gap-1 text-link hover:underline"
        >
          {t('查看分角色提示词')} <ArrowUpRight aria-hidden className="size-3.5" />
        </a>
      </details>
      <details name="development" onToggle={showGuide} className="border-b open:pb-3">
        <DetailsSummary className="py-3">{t('运行 Node.js 示例 · 待办清单助手')}</DetailsSummary>
        <Checklist connect={connect} />
      </details>
      <a href={docsUrl('examples/python/')} className={guideLink} target="_blank" rel="noopener">
        {t('运行 Python 示例 · 题录查询助手')}{' '}
        <ArrowUpRight aria-hidden className="size-4 shrink-0" />
      </a>
      <div className="mt-3 flex items-center justify-between gap-4">
        <p className="text-muted-foreground">
          {t('先在本机收发一条测试消息，核对结果后再接入空间。')}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={ready}>
          {t('选择接入方式')}
        </Button>
      </div>
    </div>
  )
}

function Checklist({ connect }: { connect: (local: boolean) => void }) {
  const t = useT()
  const commands = [
    'npm init -y',
    'npm install --save-exact @a2a-js/sdk@1.3.0 express@5.2.1',
    locale() === 'en' ? 'node agent.mjs --lang=en' : 'node agent.mjs',
  ]
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-muted-foreground">{t('按分号拆分、去重并编号，无需模型密钥。')}</p>
        <Button asChild variant="outline" size="sm">
          <a href="/starter/agent.mjs" download="agent.mjs">
            <Download aria-hidden />
            {t('下载模板')}
          </a>
        </Button>
      </div>
      <Snippet
        label={t('将 agent.mjs 放入空目录，在该目录运行（Node.js 24）')}
        code={commands.join('\n')}
      />
      <p className="text-muted-foreground">
        {t('示例只监听本机。网关与示例共用回环地址且已放行卡片和 RPC 时，可直接接入。')}{' '}
        <a
          href={docsUrl('guides/starter/')}
          target="_blank"
          rel="noopener"
          className="text-link hover:underline"
        >
          {t('验证和部署示例')} <ArrowUpRight aria-hidden className="inline size-3.5" />
        </a>
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => connect(true)}>
          {t('用 Connector 共享本机服务')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => connect(false)}>
          {t('填入本机示例地址')}
        </Button>
      </div>
    </div>
  )
}
