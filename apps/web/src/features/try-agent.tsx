import { lazy, useId, useRef, useState } from 'react'
import { CodeXml, MessagesSquare, X } from 'lucide-react'
import type { Invocation } from '@shunhua/contracts'
import { useT } from '@/i18n'
import { ChatLoading } from '@/components/loading'
import { Button } from '@/components/ui/button'
import { client } from '@/lib/api'
import { LazyPanel } from './panel-loading'
import { LocateContext } from './playground/locator'

const Session = lazy(() => {
  // 打开对话时并行下载界面。服务快照和历史仍由会话组件在鉴权后读取。
  void import('./playground').catch(() => undefined)
  return import('./agent-details').then((m) => ({ default: m.Session }))
})

type TryProps = {
  path: string
  name: string
  canInvoke?: boolean
  locate?: (call: Invocation) => void
}

export function TryAgent(props: TryProps) {
  const t = useT()
  if (props.canInvoke === false)
    return (
      <Button size="sm" variant="outline" disabled title={t('请联系空间管理员开通调用权限')}>
        {t('仅可发现')}
      </Button>
    )
  return <TryDialog {...props} />
}

function TryDialog({ path, name, locate }: TryProps) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState(false)
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          setOpen(true)
          ref.current?.showModal()
        }}
      >
        <MessagesSquare className="@max-[18rem]:hidden" />
        {t('在线体验')}
      </Button>
      <dialog
        ref={ref}
        aria-labelledby={id}
        onClose={(event) => {
          if (event.target !== event.currentTarget || event.currentTarget.open) return
          setOpen(false)
          setCode(false)
          void client.invalidateQueries({
            predicate: (q) =>
              ['registry', 'catalog', 'agent', 'space-summary'].includes(String(q.queryKey[0])),
          })
        }}
        className="m-auto h-dvh max-h-dvh w-full max-w-full flex-col overflow-hidden overscroll-contain border bg-popover text-popover-foreground shadow-xl open:flex backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/45 sm:h-[min(91dvh,54rem)] sm:w-[min(94vw,68rem)] sm:rounded-xl"
      >
        <div className="@container/chat flex shrink-0 items-center gap-1 border-b px-4 py-3">
          <h2
            className="me-auto min-w-0 truncate px-1 text-base font-semibold"
            id={id}
            title={name}
          >
            {name}
            <span className="font-normal text-muted-foreground">{t(' · 在线体验')}</span>
          </h2>
          <div ref={setToolbar} className={code ? 'hidden' : 'contents'} />
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => setCode(!code)}
          >
            {code ? <MessagesSquare /> : <CodeXml />}
            {code ? t('返回对话') : t('代码调用')}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('关闭')}
            title={t('关闭')}
            onClick={() => ref.current?.close()}
          >
            <X />
          </Button>
        </div>
        {open && (
          <LocateContext value={locate ? { path, locate } : null}>
            <LazyPanel fallback={<ChatLoading />}>
              <Session path={path} code={code} toolbar={toolbar} />
            </LazyPanel>
          </LocateContext>
        )}
      </dialog>
    </>
  )
}
