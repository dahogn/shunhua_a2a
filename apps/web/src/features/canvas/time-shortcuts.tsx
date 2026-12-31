import { locale, translate, useT, type Message } from '@/i18n'
import { useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Timer } from 'lucide-react'
import type { ActivityDay } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { Range, View } from './model'
import { clock, local } from './time'

type Props = {
  space: string
  viewer: string
  view: View
  conversation?: string
  range: Range
  change: (next: Range) => void
  compact: boolean
}

const presets = [
  ['近 5 分钟', 5],
  ['近 15 分钟', 15],
  ['近 1 小时', 60],
  ['近 6 小时', 360],
  ['近 24 小时', 1440],
  ['从现在开始观测', 0],
] as const

function summary({ from, to }: Range) {
  const start = local(from).replace('T', ' ')
  if (to === undefined)
    return { title: start + translate(' 至今'), text: start.slice(5, 16) + translate(' 至今') }
  const end = local(to).replace('T', ' ')
  const title = start + ' – ' + end
  if (to - from >= 86400000 || (to - from >= 60000 && start.slice(0, 10) !== end.slice(0, 10)))
    return { title, text: start.slice(5, 16) + ' – ' + end.slice(5, 16) }
  return {
    title,
    text: start.slice(5, 10) + ' ' + clock(from, to - from) + ' – ' + clock(to, to - from),
  }
}

export function TimeShortcuts(props: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const { title, text } = summary(props.range)
  function choose(next: Range) {
    props.change(next)
    setOpen(false)
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={t('时间快捷选择')}
        title={title}
        aria-description={title}
        className="flex h-7 min-w-7 cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 text-foreground hover:bg-muted data-[state=open]:bg-muted"
      >
        <CalendarDays size={15} className="shrink-0" />
        {!props.compact && (
          <>
            <span className="truncate">{text}</span>
            <ChevronDown size={13} className="shrink-0 text-muted-foreground" />
          </>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          sideOffset={8}
          align="end"
          collisionPadding={8}
          aria-label={t('时间快捷选择')}
          className="z-50 max-h-(--radix-popover-content-available-height) max-w-[calc(100dvw-1rem)] overflow-y-auto overscroll-contain rounded-xl border bg-popover text-xs text-popover-foreground shadow-lg"
        >
          <Choices {...props} change={choose} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function Choices(props: Props) {
  const t = useT()
  const [precise, setPrecise] = useState(false)
  return (
    <div className="flex max-[460px]:flex-col">
      <div className="flex flex-col gap-0.5 p-2 max-[460px]:grid max-[460px]:grid-cols-3">
        {presets.map(([label, minutes]) => (
          <button
            key={label}
            className="min-h-8 cursor-pointer rounded-md px-2 text-start whitespace-nowrap hover:bg-muted max-[460px]:px-1 max-[460px]:text-center"
            onClick={() => props.change({ from: Date.now() - minutes * 60000 })}
          >
            {t(label)}
          </button>
        ))}
        <button
          className="mt-auto flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-blue-700 hover:bg-muted max-[460px]:col-span-3 max-[460px]:justify-center dark:text-blue-300"
          onClick={() => setPrecise(!precise)}
        >
          {precise ? <CalendarDays size={14} /> : <Timer size={14} />}
          {precise ? t('日历热力图') : t('精确时间')}
        </button>
      </div>
      <div className="w-75 max-w-full border-s p-3 tabular-nums max-[460px]:border-s-0 max-[460px]:border-t">
        {precise ? <Precise {...props} /> : <ActivityCalendar {...props} />}
      </div>
    </div>
  )
}

function Precise({ range, change }: Pick<Props, 'range' | 'change'>) {
  const t = useT()
  const [error, setError] = useState<Message>()
  return (
    <form
      className="grid gap-3"
      onInput={() => setError(undefined)}
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const from = Date.parse(String(data.get('from')))
        const to = data.get('to') ? Date.parse(String(data.get('to'))) : undefined
        if (!Number.isFinite(from) || (to !== undefined && !Number.isFinite(to)))
          return setError('请填写有效的本地时间')
        if (to !== undefined && to <= from) return setError('结束时间应晚于开始时间')
        if ((to ?? from) > Date.now()) return setError('请选择当前或更早的时间')
        change({ from, to })
      }}
    >
      {(['from', 'to'] as const).map((field) => (
        <label key={field} className="grid min-w-0 gap-1.5">
          {field === 'from' ? t('开始时间') : t('结束时间')}
          <Input
            type="datetime-local"
            name={field}
            min="0001-01-01T00:00"
            step="0.001"
            required={field === 'from'}
            defaultValue={range[field] === undefined ? '' : local(range[field])}
            className="px-1.5 text-xs md:text-xs"
          />
        </label>
      ))}
      {error ? (
        <p role="alert" className="text-destructive">
          {t(error)}
        </p>
      ) : (
        <p className="text-muted-foreground">{t('按本地时间定位，结束时间留空表示至今。')}</p>
      )}
      <Button type="submit" size="sm" className="justify-self-end text-xs">
        {t('定位')}
      </Button>
    </form>
  )
}

const heat = [
  'bg-muted/50',
  'bg-blue-100 text-blue-950 dark:bg-blue-950 dark:text-blue-100',
  'bg-blue-200 text-blue-950 dark:bg-blue-900 dark:text-blue-100',
  'bg-blue-300 text-blue-950 dark:bg-blue-800 dark:text-blue-50',
  'bg-blue-600 text-white',
]
const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

function ActivityCalendar({ space, viewer, view, conversation, range, change }: Props) {
  const t = useT()
  const [date, setDate] = useState(() => new Date(range.from))
  const year = date.getFullYear()
  const month = date.getMonth()
  // 以本地自然日构造边界，夏令时切换日并非总是 24 小时。
  const first = new Date(year, month, 1)
  const next = new Date(year, month + 1, 1)
  const today = new Date().setHours(0, 0, 0, 0)
  const params = new URLSearchParams({
    from: first.toISOString(),
    to: next.toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })
  if (view === '业务视图') params.set('business', '1')
  if (conversation) params.set('conversationId', conversation)
  const activity = useQuery({
    queryKey: ['canvas-days', viewer, space, params.toString()],
    queryFn: () => api<ActivityDay[]>('spaces/' + space + '/canvas/activity?' + params),
    gcTime: 0,
  })
  const counts = new Map(
    activity.isSuccess ? activity.data.map(({ day, count }) => [day, count]) : [],
  )
  const peak = Math.max(1, ...counts.values())
  const offset = (first.getDay() + 6) % 7
  const days = new Date(year, month + 1, 0).getDate()
  return (
    <>
      <div className="mb-2 flex items-center justify-between">
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label={t('上个月')}
          onClick={() => setDate(new Date(year, month - 1, 1))}
        >
          <ChevronLeft />
        </Button>
        <span className="font-medium" aria-live="polite">
          {first.toLocaleDateString(locale(), { year: 'numeric', month: 'long' })}
        </span>
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label={t('下个月')}
          disabled={next.getTime() > today}
          onClick={() => setDate(next)}
        >
          <ChevronRight />
        </Button>
      </div>
      <table role="grid" aria-label={t('日历热力图')} className="w-full table-fixed text-center">
        <thead className="text-muted-foreground">
          <tr>
            {Array.from({ length: 7 }, (_, i) => (
              <th key={i} scope="col" className="pb-1 font-normal">
                {new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: 'narrow' })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: Math.ceil((days + offset) / 7) }, (_, week) => (
            <tr key={week}>
              {Array.from({ length: 7 }, (_, column) => {
                const day = week * 7 + column + 1 - offset
                if (day < 1 || day > days) return <td key={column} />
                const from = new Date(year, month, day).getTime()
                const to = new Date(year, month, day + 1).getTime()
                const key = local(from).slice(0, 10)
                const count = counts.get(key) ?? 0
                const level = Math.ceil((Math.log1p(count) / Math.log1p(peak)) * (heat.length - 1))
                const label =
                  activity.isSuccess && from <= today
                    ? key + ' · ' + t('{{count}} 次调用', { count })
                    : key
                const selected = range.from < to && (range.to ?? Infinity) > from && from <= today
                return (
                  <td key={column} className="p-0.5">
                    <button
                      data-day={day}
                      title={label}
                      aria-label={label}
                      aria-current={from === today ? 'date' : undefined}
                      aria-pressed={selected}
                      disabled={from > today}
                      tabIndex={date.getDate() === day ? 0 : -1}
                      className={cn(
                        'min-h-7 w-full cursor-pointer rounded-md enabled:hover:outline enabled:hover:outline-blue-500 disabled:cursor-default disabled:opacity-35 aria-pressed:ring-2 aria-pressed:ring-blue-500',
                        from <= today && heat[level],
                      )}
                      onFocus={() => setDate(new Date(from))}
                      onKeyDown={(e) => {
                        if (!moves[e.key] || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
                          return
                        const target = e.currentTarget
                          .closest('table')
                          ?.querySelector<HTMLButtonElement>(
                            'button[data-day="' + (day + moves[e.key]) + '"]:enabled',
                          )
                        if (!target) return
                        e.preventDefault()
                        target.focus()
                      }}
                      onClick={() => change({ from, to: from === today ? undefined : to })}
                    >
                      {day}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex min-h-6 items-center gap-1 text-muted-foreground">
        {activity.isError ? (
          <button className="min-h-6 hover:underline" onClick={() => void activity.refetch()}>
            {t('调用量加载失败，点击重试')}
          </button>
        ) : (
          <>
            <span className="me-auto">
              {activity.isPending
                ? t('正在加载…')
                : t('本月 ') +
                  t('{{count}} 次调用', {
                    count: activity.data.reduce((sum, item) => sum + item.count, 0),
                  })}
            </span>
            {t('少')}
            {heat.map((color) => (
              <i key={color} className={cn('size-3 rounded-sm', color)} />
            ))}
            {t('多')}
          </>
        )}
      </div>
    </>
  )
}
