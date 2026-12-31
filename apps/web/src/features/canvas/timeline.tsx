import { useT } from '@/i18n'
import { ChevronDown, ChevronUp, SlidersHorizontal, UnfoldHorizontal, X } from 'lucide-react'
import * as Popover from '@radix-ui/react-popover'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Range, TimeWindow } from './model'
import { TimeShortcuts } from './time-shortcuts'
import { Transport, PlaybackOptions } from './transport'
import { Track } from './track'
import type { Scope } from './use-activity'
import type { Player } from './use-player'

type Props = Scope & {
  root: Range
  source: Range
  player: Player
  live: () => void
  now: number
  loaded: boolean
  change: (range: Range) => void
  selection?: TimeWindow
  select: (value?: TimeWindow, play?: boolean) => void
  seek: (at: number, view: TimeWindow) => void
}

const settings = 'shunhua.canvas.histogram'
const clamp = (height: number) => Math.min(360, Math.max(132, Math.round(height)))
function preferences() {
  const initial = { open: true, height: 176 }
  try {
    const saved = JSON.parse(localStorage.getItem(settings) ?? 'null')
    if (typeof saved?.open === 'boolean') initial.open = saved.open
    if (Number.isFinite(saved?.height)) initial.height = clamp(saved.height)
  } catch {
    return initial
  }
  return initial
}

export function Timeline(props: Props) {
  const t = useT()
  const [{ open, height }, set] = useState(preferences)
  const drag = useRef(0)
  const footer = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(0)
  const [time, tick] = useState(Date.now)
  const [viewport, explore] = useState<TimeWindow>()
  const { selection, select, root, player } = props
  const range = selection ?? root
  const compact = width < 540
  const now = Math.max(root.from + 1, time, props.now + 1)
  const end = root.to ?? player.snapshotEnd ?? now
  const visible = viewport ?? { from: root.from, to: end }
  const focused = selection && selection.from === visible.from && selection.to === visible.to
  const fit = selection && !focused ? t('聚焦选区') : t('恢复时间视野')
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(footer.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (root.to !== undefined || viewport || player.cursor) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [root.to, viewport, !!player.cursor])
  useEffect(() => {
    try {
      localStorage.setItem(settings, JSON.stringify({ open, height }))
    } catch {
      // 隐私浏览可能禁止保存设置。
    }
  }, [open, height])

  function resize(value: number) {
    set((last) => ({ ...last, height: clamp(value) }))
  }
  function live() {
    explore(undefined)
    props.live()
  }

  return (
    <footer
      ref={footer}
      aria-label={t('调用时间轴')}
      className="@container/chart relative flex max-h-[48%] shrink-0 flex-col border-t bg-background px-4 pb-1 text-[11px] tabular-nums text-muted-foreground max-lg:max-h-[31%] max-lg:px-2"
      style={open ? { height, minHeight: 112 } : undefined}
    >
      {open && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={t('调整时间图高度')}
          aria-valuemin={132}
          aria-valuemax={360}
          aria-valuenow={height}
          className="absolute inset-x-0 -top-1 z-10 flex h-2 cursor-row-resize touch-pan-x items-center justify-center rounded-sm select-none hover:bg-primary/15 focus-visible:outline-ring"
          onPointerDown={(e) => {
            if (e.button !== 0) return
            drag.current = e.clientY + footer.current!.getBoundingClientRect().height
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(drag.current - e.clientY)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              resize(height + (e.key === 'ArrowUp' ? 12 : -12))
            }
          }}
        >
          <span className="h-1 w-10 rounded-full bg-muted-foreground/40" />
        </div>
      )}
      <Transport
        player={player}
        to={range.to ?? end}
        compact={compact}
        live={live}
        historical={range.to !== undefined}
        realtime={range.to === undefined && !player.cursor && !viewport}
      >
        {compact && (
          <Popover.Root>
            <Popover.Trigger
              aria-label={t('回放设置')}
              className="flex h-7 shrink-0 items-center justify-center gap-1 rounded px-1 hover:bg-muted"
            >
              {player.speed}× <SlidersHorizontal size={13} className="@max-[410px]/chart:hidden" />
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                side="top"
                sideOffset={6}
                className="z-40 flex gap-2 rounded-lg border bg-popover p-2 text-xs shadow-md"
              >
                <PlaybackOptions player={player} />
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
        {(selection || (viewport && (root.to !== undefined || player.cursor))) && (
          <button
            aria-label={fit}
            title={fit}
            onClick={() => explore(focused ? undefined : selection)}
            className="grid size-7 shrink-0 place-items-center rounded hover:bg-muted"
          >
            <UnfoldHorizontal size={15} />
          </button>
        )}
        <TimeShortcuts
          {...props}
          range={range}
          change={(next) => {
            explore(undefined)
            props.change(next)
          }}
          compact={width < 660}
        />
        {selection && (
          <button
            aria-label={t('清除时间选择')}
            title={t('清除时间选择')}
            className="grid size-7 shrink-0 place-items-center rounded hover:bg-muted"
            onClick={() => select()}
          >
            <X size={14} />
          </button>
        )}
        <button
          className="grid size-7 shrink-0 place-items-center rounded hover:bg-muted"
          aria-label={open ? t('折叠调用分布') : t('展开调用分布')}
          aria-expanded={open}
          onClick={() => set({ open: !open, height })}
        >
          {open ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
      </Transport>
      {open && width > 0 && (
        <Track
          {...props}
          watching={!viewport && root.to === undefined && !player.cursor}
          width={width}
          viewport={visible}
          explore={explore}
        />
      )}
    </footer>
  )
}
