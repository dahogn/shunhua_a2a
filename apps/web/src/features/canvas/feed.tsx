import { useT } from '@/i18n'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { ArrowDown, X } from 'lucide-react'
import type { InvocationFocus } from '../playground/locator'
import { Button } from '@/components/ui/button'
import { InvocationSheet } from '../records/detail'
import type { Item, Filter, Kind, Participant } from './model'
import type { Frame } from './playback'
import { Communication } from './message'
import { ListLoading } from '@/components/loading'

type Props = {
  spaceId: string
  viewer: string
  rows: Item[]
  people: Map<string, Participant>
  kind: Kind
  live: boolean
  event?: Frame
  playing: boolean
  replay: boolean
  seek: (item: Item) => void
  loading: boolean
  filter?: Filter
  select: (tag?: Filter) => void
  locate: (call: InvocationFocus) => void
  changeKind: (kind: Kind) => void
  hover: (item?: Item) => void
}

export function Feed(props: Props) {
  const t = useT()
  const { rows, filter, kind, changeKind, select } = props
  return (
    <aside
      aria-label={t('通信记录')}
      className="@container flex h-full min-h-0 flex-col bg-background text-sm"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 border-b px-3">
        <div className="ms-auto flex items-center gap-1">
          <h2 className="sr-only">{t('通信记录')}</h2>
          <span className="text-xs tabular-nums text-muted-foreground">
            {t('{{count}} 条消息', { count: rows.length })}
          </span>
          {(filter || kind !== '全部') && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => select()}
              className="h-6 px-1.5 text-xs text-muted-foreground"
            >
              {t('清除筛选')}
            </Button>
          )}
        </div>
        {filter && (
          <button
            className="mb-1 flex max-w-full items-center gap-1 rounded-md bg-blue-500/10 px-2 py-1 text-xs text-blue-600 dark:text-blue-300"
            onClick={() => select()}
          >
            <span className="truncate">{filter.label}</span>
            <X size={12} className="shrink-0" />
          </button>
        )}
        <div className="order-first flex gap-3 @sm:gap-5">
          {(['全部', '请求', '响应', '异常'] as const).map((k) => (
            <button
              key={k}
              aria-pressed={k === kind}
              className="cursor-pointer border-b-2 border-transparent py-2.5 text-[13px] text-muted-foreground hover:text-foreground aria-pressed:border-blue-500 aria-pressed:font-medium aria-pressed:text-foreground @max-md:py-1.5"
              onClick={() => changeKind(k)}
            >
              {t(k)}
            </button>
          ))}
        </div>
      </header>
      {props.loading ? (
        <div className="overflow-hidden p-3">
          <ListLoading label={t('正在加载通信记录…')} avatar />
        </div>
      ) : rows.length ? (
        <List {...props} />
      ) : (
        <p className="m-auto text-sm text-muted-foreground">
          {filter || kind !== '全部' ? t('没有符合条件的消息') : t('暂无通信记录')}
        </p>
      )}
    </aside>
  )
}

function List({
  rows,
  spaceId,
  viewer,
  people,
  live,
  hover,
  select,
  locate,
  event,
  replay,
  playing,
  seek,
  filter,
  kind,
}: Props) {
  const t = useT()
  const ref = useRef<VirtuosoHandle>(null)
  const [id, open] = useState('')
  const [unread, notify] = useState(false)
  const lastTop = useRef(0)
  const count = useRef(rows.length)
  const index = event ? rows.findIndex((row) => row.key === event.key) : -1
  const frame = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const animation = useRef(0)
  function latest() {
    following.current = true
    ref.current?.scrollTo({ top: Number.MAX_SAFE_INTEGER })
  }
  const reveal = useEffectEvent(() => {
    if (!following.current || !frame.current?.clientHeight) return
    if (live) return latest()
    if (index < 0) return
    const align = frame.current.clientHeight < 210 ? 'start' : 'end'
    ref.current?.scrollToIndex({ index, align })
  })
  // 视口变窄、正文加载后虚拟列表会重新测量行高。在测量完成后对齐当前消息。
  function measured() {
    cancelAnimationFrame(animation.current)
    animation.current = requestAnimationFrame(reveal)
  }
  function browse() {
    if (replay) following.current = false
  }
  function scroll(el: HTMLElement) {
    if (live) {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 22) {
        following.current = true
        notify(false)
      } else if (el.scrollTop < lastTop.current) following.current = false
    }
    lastTop.current = el.scrollTop
  }
  useEffect(() => {
    const observer = new ResizeObserver(measured)
    observer.observe(frame.current!)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(animation.current)
    }
  }, [])
  const wasReplaying = useRef(replay)
  const filterKey = JSON.stringify([filter?.key, kind])
  const lastFilter = useRef(filterKey)
  useLayoutEffect(() => {
    if (replay) notify(false)
    if (index >= 0) {
      following.current = true
      reveal()
    } else if (wasReplaying.current && !replay && live) latest()
    else if (lastFilter.current !== filterKey) {
      notify(false)
      if (live) latest()
      else ref.current?.scrollTo({ top: 0 })
    }
    lastFilter.current = filterKey
    wasReplaying.current = replay
  }, [index, replay, live, event?.key, event?.sequence, rows.length, filterKey])
  useEffect(() => {
    if (live && !following.current && rows.length > count.current) notify(true)
    count.current = rows.length
  }, [rows.length, live])
  return (
    <div
      ref={frame}
      className="relative min-h-0 flex-1"
      onMouseLeave={() => hover()}
      onPointerDown={browse}
      onWheel={browse}
      onKeyDown={browse}
    >
      <Virtuoso
        ref={ref}
        data={rows}
        computeItemKey={(_, item) => item.key}
        className="overscroll-contain [scrollbar-width:thin]"
        initialTopMostItemIndex={
          (live || replay) && rows.length > 1 ? { index: 'LAST', align: 'end' } : 0
        }
        defaultItemHeight={110}
        increaseViewportBy={replay ? 280 : 100}
        totalListHeightChanged={measured}
        onScroll={(event) => scroll(event.currentTarget)}
        itemContent={(_, item) => (
          <Communication
            item={item}
            active={event?.key === item.key}
            replay={replay}
            seek={() => seek(item)}
            spaceId={spaceId}
            viewer={viewer}
            people={people}
            open={open}
            select={select}
            hover={(key) => {
              if (!playing) hover(key ? item : undefined)
            }}
          />
        )}
      />
      {unread && (
        <Button className="absolute bottom-3 left-1/2 -translate-x-1/2" size="sm" onClick={latest}>
          <ArrowDown />
          {t('有新消息')}
        </Button>
      )}
      {id && (
        <InvocationSheet
          viewer={viewer}
          spaceId={spaceId}
          id={id}
          close={() => open('')}
          locate={locate}
        />
      )}
    </div>
  )
}
