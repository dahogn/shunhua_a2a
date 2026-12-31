import { useState, type ReactNode } from 'react'
import { Info } from 'lucide-react'
import { ProtocolFrame } from '@/components/a2a/display'
import { DetailsSummary } from '@/components/ui/details-summary'
import { useT } from '@/i18n'
import { Locate } from './locator'
import type { Exchange } from './use-playground'

export function BodyNotice({ call, details }: { call: Exchange; details?: boolean }) {
  const t = useT()
  const reason = call.stored?.bodyState
  const label =
    reason === 'expired'
      ? t('正文已到期')
      : reason === 'metadata'
        ? t('仅保留元数据')
        : reason === 'restricted'
          ? t('正文受限')
          : t('未保存正文')
  if (details)
    return (
      <p>
        {call.stored?.method} · {label}
      </p>
    )
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <Info className="size-4 shrink-0" />
      {t('{{reason}}，无法回看这条消息和附件。', { reason: label })}
    </p>
  )
}

function Protocol({ call, previous }: { call: Exchange; previous: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const { request, invocationId, frames } = call
  return (
    <div className="space-y-2 not-first:border-t not-first:pt-2">
      {previous && call.error && (
        <p className="text-destructive">
          {typeof call.error === 'string' ? t(call.error) : call.error.message}
        </p>
      )}
      {invocationId && <Locate id={invocationId} rpc={request?.id} />}
      {!request ? (
        <BodyNotice call={call} details />
      ) : (
        <details onToggle={(e) => setOpen(e.currentTarget.open)}>
          <DetailsSummary className="w-fit py-1 hover:text-foreground">
            {t('原始请求与响应')} · {request.method}
          </DetailsSummary>
          {open && (
            <div className="mt-2 max-h-72 space-y-2 overflow-auto overscroll-contain text-foreground">
              <h4 className="font-semibold">
                {t('A2A 请求 · ')}
                {request.method}
              </h4>
              <ProtocolFrame data={request} />
              <h4 className="border-t pt-2 font-semibold">
                {t('A2A 响应 · ')}
                {frames.length}
              </h4>
              {frames.map((frame, i) => (
                <ProtocolFrame key={i} data={frame} />
              ))}
            </div>
          )}
        </details>
      )}
    </div>
  )
}

export function CallDetails({ calls, children }: { calls: Exchange[]; children?: ReactNode }) {
  return (
    <div className="min-w-0 space-y-3 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground [overflow-wrap:anywhere]">
      {children}
      {calls.map((call, i) => (
        <Protocol
          key={call.request?.id ?? call.invocationId}
          call={call}
          previous={i < calls.length - 1}
        />
      ))}
    </div>
  )
}
