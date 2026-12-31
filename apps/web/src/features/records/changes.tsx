import { useState } from 'react'
import type { AgentChange, Invocation } from '@shunhua/contracts'
import { Diamond } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { TableRow, TableCell } from '@/components/ui/table'
import { useT } from '@/i18n'
import { changeDate, changeTitle, ChangeView } from '../changes'

export function ChangeSheet({
  change,
  call,
  close,
}: {
  change: AgentChange
  call?: Invocation
  close: () => void
}) {
  const t = useT()
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <SheetContent className="w-full gap-0 sm:max-w-lg">
        <SheetHeader className="px-6 pe-10 pt-6">
          <SheetTitle>{t('变更详情')}</SheetTitle>
          <SheetDescription className="break-all">{change.targetName}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-6 pb-6">
          {call?.agentVersion && (
            <p className="text-xs break-all text-muted-foreground">
              {t('调用时已同步版本')} · {call.agentVersion}
            </p>
          )}
          <div className="border-t pt-4">
            <ChangeView
              change={change}
              at={call && Date.parse(call.startedAt)}
              snapshotId={call?.snapshotId}
            />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {t('检测时间仅表示网关首次发现卡片变化的时间。')}
          </p>
        </div>
      </SheetContent>
    </Sheet>
  )
}

export function recentChange(call: Invocation) {
  const { change } = call
  return (
    change &&
    ((change.kind === 'changed' && call.snapshotId !== change.id) ||
      Date.parse(call.startedAt) - Date.parse(change.detectedAt) < 3600000)
  )
}

export function CallChange({ call }: { call: Invocation }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const { change } = call
  if (!change) return null
  const minutes = Math.floor((Date.parse(call.startedAt) - Date.parse(change.detectedAt)) / 60000)
  const pending = change.kind === 'changed' && call.snapshotId !== change.id
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      {pending
        ? t('调用时有变更待同步')
        : minutes < 1
          ? t('调用前 1 分钟内检测到变更')
          : minutes < 60
            ? t('调用前 {{count}} 分钟检测到变更', { count: minutes })
            : changeDate(new Date(change.detectedAt))}
      <button
        type="button"
        className="min-h-6 cursor-pointer text-link hover:underline"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {t('查看变更')}
      </button>
      {open && <ChangeSheet call={call} change={change} close={() => setOpen(false)} />}
    </div>
  )
}

// 分隔线只落在本页两次调用之间。变更不参与调用计数、排序或分页。
export function pageChanges(calls: Invocation[], descending: boolean) {
  const result = new Map<string, AgentChange[]>()
  const seen = new Set<string>()
  const ordered = descending ? calls.toReversed() : calls
  for (const { change } of ordered) {
    if (!change || seen.has(change.id)) continue
    seen.add(change.id)
    const at = Date.parse(change.detectedAt)
    const index = ordered.findIndex((call) => Date.parse(call.startedAt) >= at)
    if (index < 1) continue
    const id = ordered[descending ? index - 1 : index].id
    const group = result.get(id) ?? []
    group.push(change)
    result.set(id, group)
  }
  for (const group of result.values())
    group.sort(
      (a, b) => (descending ? -1 : 1) * (Date.parse(a.detectedAt) - Date.parse(b.detectedAt)),
    )
  return result
}

export function ChangeRow({
  change,
  columns,
  show,
}: {
  change: AgentChange
  columns: number
  show: (id: string) => void
}) {
  const t = useT()
  return (
    <TableRow className="bg-muted/35">
      <TableCell colSpan={columns} className="px-3 py-0">
        <button
          className="flex w-full cursor-pointer items-center gap-2 py-2 text-xs text-muted-foreground hover:text-link"
          aria-haspopup="dialog"
          onClick={() => show(change.id)}
        >
          <Diamond
            aria-hidden
            className={change.risky ? 'size-3 fill-amber-500 text-amber-500' : 'size-3'}
          />
          <time dateTime={change.detectedAt} className="tabular-nums">
            {changeDate(new Date(change.detectedAt))}
          </time>
          <span>{t('检测到变更')}</span>
          <span className="max-w-52 truncate text-foreground">{change.targetName}</span>
          <span className="max-w-60 truncate">{changeTitle(change)}</span>
          <span className="ms-auto text-link">{t('查看变更')}</span>
        </button>
      </TableCell>
    </TableRow>
  )
}
