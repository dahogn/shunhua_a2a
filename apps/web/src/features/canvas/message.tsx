import { dateFormat, locale, useT } from '@/i18n'
import { useMemo, useState, useLayoutEffect, useRef } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { ArrowDownLeft, ArrowUpRight, CircleAlert } from 'lucide-react'
import { taskStateFromJSON } from '@a2a-js/sdk'
import { taskLabel } from '@/lib/a2a/protocol'
import { CopyButton } from '@/components/copy-button'
import { cn } from '@/lib/utils'
import { useInvocation } from '../records/detail'
import { excerpt } from './content'
import { Avatar } from './nodes'
import { target, type Item, type Participant, type Tag, type Filter } from './model'

const tones = [
  'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  'bg-teal-500/10 text-teal-700 dark:text-teal-300',
  'bg-pink-500/10 text-pink-700 dark:text-pink-300',
]
const kinds = {
  请求: [ArrowUpRight, 'text-blue-600 dark:text-blue-400'],
  响应: [ArrowDownLeft, 'text-teal-700 dark:text-teal-400'],
  异常: [CircleAlert, 'text-destructive'],
} as const

function Badge({ tag, select }: { tag: Tag; select: (tag: Filter) => void }) {
  const { label, color, id } = tag
  return (
    <span
      className={cn(
        'group/tag inline-flex items-center rounded-md text-[11px] font-medium [&_button]:cursor-pointer [&_button.size-8]:size-5 [&_svg]:size-3',
        color === undefined ? 'bg-muted text-muted-foreground' : tones[color % tones.length],
      )}
    >
      <button
        title={id}
        className="py-0.5 ps-1.5 pe-0.5 hover:underline"
        onClick={() => select(tag)}
      >
        {label}
      </button>
      <span className="inline-flex opacity-60 group-focus-within/tag:opacity-100 group-hover/tag:opacity-100">
        <CopyButton label={label + ' ID'} value={id} />
      </span>
    </span>
  )
}
const time = dateFormat({
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
})

type Props = {
  viewer: string
  spaceId: string
  people: Map<string, Participant>
  item: Item
  active: boolean
  replay: boolean
  seek: () => void
  hover: (key: string) => void
  select: (tag: Filter) => void
  open: (id: string) => void
}

export function Communication({
  viewer,
  spaceId,
  item,
  people,
  select,
  hover,
  open,
  active,
  replay,
  seek,
}: Props) {
  const t = useT()
  const { call, at, kind } = item
  const query = useInvocation({ viewer, spaceId, id: call.id })
  const request = kind === '请求'
  const showTask = !request || !call.responseAt
  const update = showTask && call.update
  const issue = showTask && call.issue
  const sender = people.get(request ? call.caller : target(call))!
  const recipient = people.get(request ? target(call) : call.caller)!
  const partial = replay && call.status === 'RUNNING' && !request
  const text = useMemo(() => {
    if (query.isError) return query.error.message
    if (!query.data) return ''
    const detail = partial
      ? {
          ...query.data,
          status: 'RUNNING' as const,
          failure: null,
          events: query.data.events.slice(0, call.sequence),
        }
      : query.data
    return excerpt(detail, request, !!update)
  }, [query.data, query.error, query.isError, request, update, partial, call.sequence, t])
  const duration =
    !request && call.status !== 'RUNNING' && !query.isError ? query.data?.durationMs : null
  const [Icon, tone] = kinds[kind]
  const [expanded, expand] = useState(false)
  const [long, measure] = useState(false)
  const body = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = body.current!
    const observer = new ResizeObserver(() => {
      if (!expanded) measure(el.scrollHeight > el.clientHeight + 1)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, expanded])
  const date = new Date(at)
  return (
    <article
      aria-current={active ? 'step' : undefined}
      data-message-key={item.key}
      onMouseEnter={() => hover(item.key)}
      onMouseLeave={() => hover('')}
      className={cn(
        'relative flex gap-2.5 border-b border-border/65 px-4 py-3.5 transition-colors @max-md:gap-2 @max-md:px-3 @max-md:py-2',
        active
          ? 'bg-blue-500/[.075] shadow-[inset_3px_0_var(--color-blue-500)]'
          : 'hover:bg-muted/35 focus-within:bg-muted/30',
      )}
    >
      <Avatar person={sender} small />
      <div className="min-w-0 flex-1">
        <button
          className="block w-full cursor-pointer text-left after:absolute after:inset-0"
          onClick={seek}
          title={t('定位到此事件')}
        >
          <span className="flex items-baseline gap-1.5 text-[13px] @min-[26rem]:text-sm">
            <strong className="truncate font-semibold" title={sender.name}>
              {sender.name}
            </strong>
            <span className="truncate text-blue-600 dark:text-blue-400" title={recipient.name}>
              @{recipient.name}
            </span>
            <time
              className="ms-auto shrink-0 text-[11px] tabular-nums text-muted-foreground"
              dateTime={at}
              title={date.toLocaleString(locale()) + t(' · 定位到此事件')}
            >
              {time(date)}
            </time>
          </span>
          <span
            ref={body}
            aria-busy={query.isPending}
            className={cn(
              'mt-1 block text-sm leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere]',
              !expanded && 'line-clamp-4',
              kind === '异常' && tone,
            )}
          >
            {query.isPending ? (
              <>
                <span className="sr-only">{t('正在读取…')}</span>
                <Skeleton className="my-1.5 w-4/5" />
              </>
            ) : (
              text
            )}
          </span>
        </button>
        {long && (
          <button
            className="relative text-xs text-link"
            onClick={() => expand(!expanded)}
            aria-expanded={expanded}
          >
            {expanded ? t('收起正文') : t('展开全文')}
          </button>
        )}
        <div className="relative mt-2 flex flex-wrap items-center gap-1.5 @max-md:mt-1 @max-md:gap-1">
          {call.tags.map((tag) => (
            <Badge key={tag.key} tag={tag} select={select} />
          ))}
          <span className={cn('inline-flex items-center gap-0.5 text-[11px] font-medium', tone)}>
            <Icon size={13} />
            {t(kind)}
          </span>
          {duration != null && (
            <span className="text-[11px] tabular-nums text-muted-foreground">{duration} ms</span>
          )}
          {replay && active && !request && call.sequence > 1 && call.status !== 'DISCONNECTED' && (
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {t('第 {{frame}} 帧', { frame: call.sequence })}
            </span>
          )}
          {update && (
            <button
              className="text-xs text-link hover:underline"
              onClick={() => open(update.id)}
              title={t('查看任务更新')}
            >
              {t('任务更新 · ')}
              {taskLabel(taskStateFromJSON(update.taskState)) ?? t('查看结果')}
            </button>
          )}
          {issue && (
            <button
              className="text-xs text-destructive hover:underline"
              onClick={() => open(issue.id)}
              title={t('查看最近一次任务操作异常')}
            >
              {issue.method === 'CancelTask'
                ? t('取消异常')
                : issue.method === 'SubscribeToTask'
                  ? t('订阅异常')
                  : t('查询异常')}
            </button>
          )}
          <button
            className="ms-auto min-h-6 cursor-pointer px-1 text-xs text-muted-foreground hover:text-link"
            onClick={() => open(call.id)}
          >
            {t('详情')}
          </button>
        </div>
      </div>
    </article>
  )
}
