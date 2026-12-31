import { docsUrl, useT } from '@/i18n'
import { useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  FlaskConical,
  PenLine,
  ScanEye,
  Search,
  UserRound,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { question, roles, sources, steps, type Role } from '../overview/replay'

const icons = { report: PenLine, reader: BookOpen, search: Search, review: ScanEye }

// 这份公开案例中，每个服务接收一次请求，分别与反向的回复配对。
const calls = (Object.keys(icons) as (keyof typeof icons)[])
  .map((service) => {
    const request = steps.find((s) => s.to === service)!
    const reply = steps.find((s) => s.from === service && s.to === request.from)!
    return { service, request, reply, Icon: icons[service] }
  })
  .sort((a, b) => a.request.at - b.request.at)

type Call = (typeof calls)[number]

function CallTree({
  from,
  selected,
  select,
}: {
  from: Role
  selected: Call
  select: (call: Call) => void
}) {
  const t = useT()
  const children = calls.filter((call) => call.request.from === from)
  if (!children.length) return null
  return (
    <ul className="ml-4">
      {children.map((call) => (
        <li
          key={call.service}
          className="relative pt-1 pl-4 before:absolute before:inset-y-0 before:left-0 before:border-l after:absolute after:top-6 after:left-0 after:w-4 after:border-t last:before:h-6"
        >
          <Button
            variant="ghost"
            aria-pressed={selected === call}
            onClick={() => select(call)}
            className="h-10 w-full justify-start rounded-lg aria-pressed:bg-link/10 aria-pressed:text-link has-[>svg]:px-2"
          >
            <call.Icon /> {t(roles[call.service])}
          </Button>
          <CallTree from={call.service} selected={selected} select={select} />
        </li>
      ))}
    </ul>
  )
}

export function DemoSpace({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const opener = useRef<HTMLElement | null>(null)
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45" />
        <Dialog.Content
          onOpenAutoFocus={() => {
            opener.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={() => opener.current?.focus()}
          className="fixed inset-0 z-50 m-auto flex h-fit max-h-dvh w-full max-w-3xl flex-col overflow-hidden bg-popover text-popover-foreground shadow-xl sm:max-h-[92dvh] sm:w-[94vw] sm:rounded-2xl sm:border"
        >
          <header className="flex items-center justify-between px-5 py-2 md:px-6">
            <Dialog.Title className="flex items-center gap-2 text-sm font-medium">
              <FlaskConical className="size-4 text-link" />
              {t(' Research Lab · 示例回放')}
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t('关闭示例回放')}>
                <X />
              </Button>
            </Dialog.Close>
          </header>
          <div className="overflow-y-auto overscroll-contain">
            <div className="px-5 pt-2 pb-5 md:px-6">
              <h2 className="text-lg font-semibold md:text-xl">{t(question)}</h2>
              <Dialog.Description className="mt-2 text-sm leading-6 text-muted-foreground">
                {t('查看一次真实报告任务的脱敏摘要。回放不会调用服务、产生费用或写入空间。')}
              </Dialog.Description>
            </div>
            <Replay />
            <footer className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-xs text-muted-foreground md:px-6">
              <p>{t('报告助手和研读助手自行选择下游服务，网关负责转发和记录。')}</p>
              <a
                href={docsUrl('examples/research-lab/')}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-1 text-link hover:underline"
              >
                {t('如何核对这些调用 ')}
                <ArrowUpRight size={14} />
              </a>
            </footer>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Replay() {
  const t = useT()
  const [selected, select] = useState(calls[0])
  const { request, reply } = selected
  return (
    <div className="grid border-y md:grid-cols-[18rem_1fr]">
      <nav className="bg-muted/40 px-5 py-4 md:p-6" aria-label={t('选择服务查看调用')}>
        <h3 className="mb-3 text-sm text-muted-foreground">{t('选择服务，查看调用记录')}</h3>
        <div className="flex items-center gap-2 px-2 text-sm font-medium">
          <UserRound size={16} /> {t(roles.user)}
        </div>
        <CallTree from="user" selected={selected} select={select} />
      </nav>
      <section
        aria-live="polite"
        aria-atomic="true"
        className="px-5 py-4 text-sm md:min-h-80 md:border-l md:p-6"
      >
        <h3 className="mb-5 flex flex-wrap items-center gap-2 font-semibold md:text-base">
          {t(roles[request.from])} <ArrowRight size={16} aria-label={t('调用')} />{' '}
          {t(roles[request.to])}
        </h3>
        {[request, reply].map((step) => (
          <div key={step.at} className="mb-4">
            <h4 className="mb-1 flex items-center gap-2 font-medium">
              <span className="text-link">{step === request ? t('请求') : t('响应')}</span>
              {t(step.title)}
              <span className="ml-auto text-xs font-normal text-muted-foreground">
                {t('第 {{at}} 秒', { at: step.at })}
              </span>
            </h4>
            <p className="leading-6 text-muted-foreground">{t(step.detail)}</p>
          </div>
        ))}
        {selected.service === 'report' && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {t('报告引用')}
            {sources.map(({ title, doi, paper }) => (
              <a
                key={doi}
                className="inline-flex items-center gap-1 text-link hover:underline"
                title={paper}
                href={'https://doi.org/' + doi}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t(title)} <ArrowUpRight size={14} />
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
