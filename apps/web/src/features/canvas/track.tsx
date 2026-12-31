import { useT } from '@/i18n'
import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import {
  activity,
  autoSeconds,
  barWidth,
  changeMarkers,
  histogram,
  intervalLabel,
  statistics,
  timeTicks,
} from './histogram'
import type { Range, TimeWindow } from './model'
import { clock, covers, editWindow, pan, zoom, type Edit } from './time'
import { Playhead } from './transport'
import { useActivity, type Scope } from './use-activity'
import type { Player } from './use-player'
import { useTrack } from './use-track'
import { ChangeMarkers } from './change-markers'

type Props = Scope & {
  now: number
  viewport: TimeWindow
  source: Range
  loaded: boolean
  watching: boolean
  selection?: TimeWindow
  width: number
  player: Player
  explore: (view: TimeWindow) => void
  select: (range: TimeWindow, play?: boolean) => void
  seek: (at: number, view: TimeWindow) => void
}

const help = '单击定位 · 双击回放片段 · 拖动框选 · 滚轮缩放 · 拖动刻度平移'

export function Track(props: Props) {
  const t = useT()
  const { width, player, viewport, selection, select, explore, source, loaded } = props
  const { calls, pending, error, changes, changeError } = useActivity(
    props,
    viewport,
    source,
    player.calls,
    loaded,
    props.watching,
  )
  const { view, draft, hover, handlers, lock } = useTrack({
    ...props,
    pause: player.pause,
    seek: (at) => props.seek(at, viewport),
    segment: (at) => {
      const bin = bucketAt(at)
      if (bin && !pending) return activity(calls, bin, at)
    },
  })
  const { from, to } = view
  const conversationCalls = props.conversation ? calls : undefined
  const markers = useMemo(
    () => changeMarkers(changes, { from, to }, width, conversationCalls),
    [changes, from, to, width, conversationCalls],
  )
  const span = to - from
  const seconds = autoSeconds(span, width)
  const bins = useMemo(() => histogram(calls, from, to, seconds), [calls, from, to, seconds])
  const peak = bins.reduce((max, b) => Math.max(max, b.total), 0)
  const ticks = timeTicks(from, to, seconds, width)
  const chosen = draft ?? selection
  const counts = useMemo(() => chosen && statistics(calls, chosen), [calls, chosen])
  const x = (time: number) => ((time - from) / span) * width
  const left = chosen ? Math.max(0, x(chosen.from)) : 0
  const right = chosen ? Math.min(width, x(chosen.to)) : width
  const hit = hover !== undefined ? Math.min(to - 1, from + Math.round(hover * span)) : undefined
  const bucketAt = (at: number) => bins.find((b) => b.from <= at && at < b.to)
  const hovered = hit !== undefined && bucketAt(hit)
  const inside =
    hit !== undefined && chosen && !covers(chosen, view) && hit >= chosen.from && hit < chosen.to
  const offset = draft ? (left + right) / 2 : hover !== undefined ? hover * width : undefined

  function adjust(action: Edit, event: React.KeyboardEvent) {
    if (!selection || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const step = event.shiftKey ? 1 : Math.round(seconds * 1000)
    select(editWindow(view, selection, action, event.key === 'ArrowLeft' ? -step : step))
  }
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="mb-1.5 flex h-5 shrink-0 items-center gap-3 whitespace-nowrap @max-sm/chart:gap-2">
        {chosen && counts ? (
          <div
            role="group"
            aria-label={t('选区统计')}
            className="flex min-w-0 items-center gap-2 text-foreground @lg/chart:gap-3"
          >
            <span className="font-medium text-blue-700 dark:text-blue-300">{t('选区')}</span>
            <span>
              {t('调用 ')}
              {counts.total}
            </span>
            <span className={cn(counts.errors && 'text-destructive')}>
              {t('异常 ')}
              {counts.errors}
            </span>
            <span>
              {t('智能体 ')}
              {counts.agents}
            </span>
            <span className="hidden text-muted-foreground @min-[460px]/chart:inline @min-[660px]/chart:hidden">
              {clock(chosen.from, chosen.to - chosen.from)} –{' '}
              {clock(chosen.to, chosen.to - chosen.from)}
            </span>
          </div>
        ) : (
          <>
            <span className="flex items-center gap-1.5">
              <i className="size-2 rounded-xs bg-teal-600 dark:bg-teal-400" />
              {t('正常', { context: 'call' })}
            </span>
            <span className="flex items-center gap-1.5">
              <i className="size-2 rounded-xs bg-rose-500" />
              {t('异常', { context: 'call' })}
            </span>
            {markers.length > 0 && (
              <span className="flex items-center gap-1.5">
                <i className="size-2 rotate-45 rounded-[1px] bg-amber-600 dark:bg-amber-400" />
                {t('智能体变更')}
              </span>
            )}
            <span
              className={cn(
                'hidden truncate',
                markers.length ? '@2xl/chart:inline' : '@xl/chart:inline',
              )}
            >
              {t('拖动框选 · 双击回放 · 滚轮缩放 · 拖动刻度平移')}
            </span>
          </>
        )}
        <span className="ms-auto" role="group" aria-label={t('统计间隔')} title={t(help)}>
          {error
            ? t('分布读取失败')
            : changeError
              ? t('变更读取失败')
              : pending
                ? t('读取中…')
                : t('每格 ') + intervalLabel(seconds)}
        </span>
      </div>
      <span className="sr-only" aria-live="polite">
        {selection && t('已选 ') + clock(selection.from, 0) + t(' 到 ') + clock(selection.to, 0)}
      </span>
      {offset !== undefined && (
        <div
          className="pointer-events-none absolute bottom-full z-20 w-max max-w-full -translate-x-1/2 rounded-md border bg-popover px-2.5 py-1.5 text-popover-foreground shadow-sm"
          style={{ left: 'clamp(118px,' + offset + 'px,100% - 118px)' }}
        >
          {draft ? (
            <>
              {clock(draft.from, 0)} – {clock(draft.to, 0)}
              <br />
              {t('调用 ')}
              {counts?.total}
              {t(' · 异常 ')}
              {counts?.errors}
              {t(' · 智能体 ')}
              {counts?.agents}
            </>
          ) : (
            <>
              {hit !== undefined && clock(hit, span >= 86400000 ? span : 0)}
              {hovered && (
                <>
                  {' '}
                  {t('· 正常 ')}
                  {hovered.total - hovered.errors}
                  {t(' · 异常 ')}
                  {hovered.errors}
                </>
              )}
              <div className="text-muted-foreground">
                {t('单击定位 · ')}
                {inside ? t('拖动选区') : t('拖动框选')}
                {hovered && t(' · 双击回放')}
              </div>
            </>
          )}
        </div>
      )}
      <div {...handlers} className="relative flex min-h-0 flex-1 touch-pan-y flex-col select-none">
        <div
          className={cn(
            'relative min-h-0 flex-1',
            inside ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair',
          )}
        >
          <svg
            role="img"
            aria-label={t('调用密度')}
            aria-description={t(help)}
            className="block h-full w-full border-b"
          >
            {[0, 0.5].map((y) => (
              <line
                key={y}
                x1={0}
                x2={width}
                y1={y * 100 + '%'}
                y2={y * 100 + '%'}
                strokeDasharray="3 4"
                className="stroke-border"
              />
            ))}
            {bins.map((bin) => {
              const start = x(bin.from)
              const slot = x(bin.to) - start
              const w = Math.max(3, barWidth(slot))
              const a = Math.min(width - w, Math.max(0, start + (slot - w) / 2))
              const height = (94 * bin.total) / peak
              const errors = (height * bin.errors) / bin.total
              return (
                <g key={bin.from} opacity={hovered === bin ? 1 : 0.88}>
                  {bin.total > bin.errors && (
                    <rect
                      x={a}
                      width={w}
                      y={100 - height + errors + '%'}
                      height={height - errors + '%'}
                      rx={1}
                      className="fill-teal-600 dark:fill-teal-400"
                    />
                  )}
                  {bin.errors > 0 && (
                    <rect
                      x={a}
                      width={w}
                      y={100 - height + '%'}
                      height={errors + '%'}
                      rx={1}
                      className="fill-rose-500"
                    />
                  )}
                </g>
              )
            })}
          </svg>
          {chosen && (
            <>
              <div
                className="pointer-events-none absolute inset-y-0 left-0 bg-background/65"
                style={{ width: Math.min(width, left) }}
              />
              <div
                className="pointer-events-none absolute inset-y-0 right-0 bg-background/65"
                style={{ width: width - Math.max(0, right) }}
              />
              {left < right && (
                <button
                  data-edit="move"
                  aria-label={t('移动选区')}
                  aria-description={t('左右方向键移动选区，按住 Shift 精调')}
                  onKeyDown={(e) => adjust('move', e)}
                  onClick={(e) => {
                    if (!e.detail) explore(chosen)
                  }}
                  className={cn(
                    'absolute inset-y-0 border-y border-blue-500/50 bg-blue-500/10 focus-visible:outline-blue-500',
                    covers(chosen, view)
                      ? 'cursor-crosshair'
                      : 'cursor-grab active:cursor-grabbing',
                  )}
                  style={{ left, width: Math.max(1, right - left) }}
                />
              )}
              {(['from', 'to'] as const).map((side) => {
                const position = x(chosen[side])
                if (position < 0 || position > width) return null
                return (
                  <button
                    key={side}
                    data-edit={side}
                    aria-label={side === 'from' ? t('调整选区起点') : t('调整选区终点')}
                    aria-description={t('左右方向键调整，按住 Shift 精调')}
                    onKeyDown={(e) => adjust(side, e)}
                    className="absolute inset-y-0 flex w-4 cursor-ew-resize items-center justify-center focus-visible:outline-blue-500"
                    style={{
                      left: position - (right - left < 26 ? (side === 'from' ? 15 : 1) : 8),
                    }}
                  >
                    <span
                      className="absolute inset-y-0 w-0.5 bg-blue-600"
                      style={
                        right - left < 26 ? { [side === 'from' ? 'right' : 'left']: 0 } : undefined
                      }
                    />
                    <span className="relative h-5 w-2 rounded-sm bg-blue-600 after:absolute after:inset-y-1 after:left-1/2 after:w-px after:bg-white" />
                  </button>
                )
              })}
            </>
          )}
          {hover !== undefined && (
            <div
              className="pointer-events-none absolute inset-y-0 w-px bg-foreground/40"
              style={{ left: hover * width }}
            />
          )}
          <Playhead
            player={player}
            from={from}
            to={to}
            freeze={lock}
            seek={(at) => props.seek(at, view)}
          />
        </div>
        <button
          data-ruler
          aria-label={t('平移时间刻度')}
          aria-description={t('左右方向键平移，上下方向键缩放')}
          title={t('拖动平移 · 滚轮缩放')}
          className="relative h-6 w-full shrink-0 cursor-grab whitespace-nowrap active:cursor-grabbing"
          onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
            e.preventDefault()
            const now = Math.max(Date.now(), props.now + 1, to)
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown')
              explore(zoom(view, 0.5, e.key === 'ArrowUp' ? 0.5 : 2, now))
            else explore(pan(view, span * (e.key === 'ArrowLeft' ? -0.25 : 0.25), now))
          }}
        >
          {ticks.map(({ start, x }) => (
            <span
              className="absolute top-0 -translate-x-1/2 pt-1.5 before:absolute before:top-0 before:left-1/2 before:h-1 before:w-px before:bg-border"
              key={start}
              style={{ left: x }}
            >
              {clock(start, seconds < 1 ? 0 : span)}
            </span>
          ))}
        </button>
      </div>
      <ChangeMarkers markers={markers} until={player.cursor?.at ?? to - 1} pause={player.pause} />
    </div>
  )
}
