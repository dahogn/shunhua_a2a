import { useT } from '@/i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { ChevronsRight, Pause, Play, Radio, SkipBack, SkipForward, Square } from 'lucide-react'
import { SelectField, SelectItem } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { clock } from './time'
import type { TimeWindow } from './model'
import { playTime, type Cursor } from './playback'
import type { Player } from './use-player'
import './transport.css'

function useTime(cursor: Cursor | undefined, end: number) {
  const [tick, set] = useState(0)
  useEffect(() => {
    if (!cursor?.segment) return
    let frame = 0
    function update(time: number) {
      set(time)
      if (time < cursor!.segment!.end) frame = requestAnimationFrame(update)
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [cursor])
  return cursor ? playTime(cursor, tick) : end
}

function Readout({ player, to }: { player: Player; to: number }) {
  const t = useT()
  const at = useTime(player.cursor, player.marker ?? to)
  const index = player.cursor?.index
  return (
    <span className="flex items-center gap-2 whitespace-nowrap tabular-nums">
      <time className="text-xs font-medium text-foreground" dateTime={new Date(at).toISOString()}>
        {clock(at, player.cursor || player.marker !== undefined ? 0 : 60000)}
      </time>
      <span className="hidden @2xl/chart:inline">
        {index === undefined
          ? t('{{count}} 个事件', { count: player.events.length })
          : index + 1 + ' / ' + player.events.length}
      </span>
    </span>
  )
}

type Controls = {
  player: Player
  live: () => void
  to: number
  realtime: boolean
  historical: boolean
  compact: boolean
  children: ReactNode
}

const action =
  'grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-35'
export function PlaybackOptions({ player }: { player: Player }) {
  const t = useT()
  const { speed, skip, configure } = player
  return (
    <>
      <SelectField
        compact
        aria-label={t('播放倍速')}
        title={t('播放倍速')}
        className="shrink-0 border-0 px-1 font-medium text-foreground shadow-none hover:bg-muted"
        value={String(speed)}
        onValueChange={(value) => configure(Number(value), skip)}
      >
        {[0.25, 0.5, 1, 2, 4, 8, 16].map((rate) => (
          <SelectItem key={rate} value={String(rate)}>
            {rate}×
          </SelectItem>
        ))}
      </SelectField>
      <button
        aria-label={t('跳过空闲')}
        title={skip ? t('跳过空闲已开启，超过 3 秒的间隔按 1 秒播放') : t('跳过空闲')}
        aria-pressed={skip}
        onClick={() => configure(speed, !skip)}
        className={cn(
          action,
          'flex w-auto min-w-7 items-center justify-center gap-1 rounded-md text-muted-foreground aria-pressed:bg-blue-500/10 aria-pressed:text-blue-700 @3xl/chart:px-2 dark:aria-pressed:text-blue-300',
        )}
      >
        <ChevronsRight size={16} />
        <span className="@max-3xl/chart:hidden">{t('跳过空闲')}</span>
      </button>
    </>
  )
}

export function Transport({ player, live, to, realtime, historical, compact, children }: Controls) {
  const t = useT()
  const { cursor, playing, events, step, toggle } = player
  const name = playing ? t('暂停') : t('播放')
  return (
    <div
      role="group"
      aria-label={t('历史回放')}
      className="flex shrink-0 items-center gap-0.5 py-1.5 @xl/chart:gap-1 @max-md/chart:py-1 @max-[410px]/chart:gap-0"
    >
      <button
        aria-label={t('上一事件')}
        title={t('上一事件')}
        className={action}
        disabled={!events.length || (!!cursor && cursor.index <= 0)}
        onClick={() => step(-1)}
      >
        <SkipBack size={15} />
      </button>
      <button
        aria-label={name}
        title={name}
        className={cn(action, 'size-8 bg-blue-600 text-white hover:bg-blue-700')}
        disabled={!events.length}
        onClick={toggle}
      >
        {playing ? (
          <Pause size={14} fill="currentColor" />
        ) : (
          <Play size={14} fill="currentColor" className="ms-0.5" />
        )}
      </button>
      <button
        aria-label={t('下一事件')}
        title={t('下一事件')}
        className={action}
        disabled={!events.length || cursor?.index === events.length - 1}
        onClick={() => step(1)}
      >
        <SkipForward size={15} />
      </button>
      {!compact && <PlaybackOptions player={player} />}

      <div className="ps-1 @max-[370px]/chart:hidden">
        <Readout player={player} to={to} />
      </div>
      <div className="ms-auto" />
      {cursor && historical && (
        <button
          className={cn(
            action,
            'flex w-auto min-w-7 items-center justify-center gap-1 rounded-md @2xl/chart:px-1.5 text-xs',
          )}
          aria-label={t('退出回放')}
          title={t('退出回放，查看所选范围')}
          onClick={player.reset}
        >
          <Square size={12} />
          <span className="hidden @2xl/chart:inline">{t('退出回放')}</span>
        </button>
      )}
      {!realtime && (
        <button
          className={cn(
            action,
            'flex w-auto min-w-7 items-center justify-center gap-1 rounded-md text-blue-700 @xl/chart:px-1.5 dark:text-blue-300',
          )}
          onClick={live}
          aria-label={t('回到实时')}
          title={t('回到实时')}
        >
          <Radio size={16} />
          <span className="hidden whitespace-nowrap @xl/chart:inline">{t('回到实时')}</span>
        </button>
      )}
      {children}
    </div>
  )
}

type Track = { from: number; to: number; player: Player }
export function Playhead({
  from,
  to,
  player,
  freeze,
  seek,
}: Track & {
  freeze: (view?: TimeWindow) => void
  seek: (at: number) => void
}) {
  const t = useT()
  const { cursor, events } = player
  const position = useTime(cursor, player.marker ?? to)
  const visible = (cursor || player.marker !== undefined) && position >= from && position <= to
  const ratio = (position - from) / (to - from)
  return (
    <div className="pointer-events-none absolute inset-0">
      {visible && (
        <div
          className="absolute inset-y-0 z-10 w-px bg-foreground shadow-[0_0_0_1px_var(--background)]"
          style={{ left: ratio * 100 + '%' }}
        />
      )}
      <input
        type="range"
        className={cn('canvas-playhead pointer-events-auto absolute', !visible && 'idle')}
        min={from}
        max={to}
        step={1}
        value={Math.min(to, Math.max(from, position))}
        disabled={!events.length && !cursor}
        aria-label={t('播放时刻')}
        aria-valuetext={clock(position, 0)}
        title={t('拖动定位，方向键切换事件')}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          freeze({ from, to })
          player.pause()
        }}
        onLostPointerCapture={() => freeze(undefined)}
        onChange={(e) => seek(e.target.valueAsNumber)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            player.step(e.key === 'ArrowLeft' ? -1 : 1)
          }
        }}
      />
      {visible && (
        <time
          className="absolute bottom-0 z-20 -translate-x-1/2 rounded bg-foreground px-1 text-background @min-[370px]/chart:hidden"
          style={{ left: 'clamp(45px,' + ratio * 100 + '%,100% - 45px)' }}
        >
          {clock(position, 0)}
        </time>
      )}
    </div>
  )
}
