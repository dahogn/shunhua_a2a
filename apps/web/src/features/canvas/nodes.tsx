import { useT } from '@/i18n'
import { useState, type CSSProperties } from 'react'
import { Handle, Position, useStore, type Node, type NodeProps } from '@xyflow/react'
import {
  Aperture,
  Atom,
  BookOpenText,
  Boxes,
  ChartNoAxesColumn,
  ChartSpline,
  Compass,
  Dna,
  FileCheck2,
  FileText,
  Flower,
  Languages,
  Layers,
  Link2,
  Network,
  Newspaper,
  Orbit,
  Origami,
  ScanSearch,
  ShieldCheck,
  SquareTerminal,
  Telescope,
  UserRound,
  Waypoints,
  Waves,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Participant } from './model'
import type { Pulse } from './stream'

export type CardNode = Node<
  Participant & {
    dim: boolean
    highlight: boolean
    running: boolean
    burst?: Pulse
    focus?: '请求' | '响应' | '异常'
  },
  'participant'
>

// 与通信记录共用头像。未设置头像时为同一名称提供稳定的图案和配色。
const marks = [
  [Languages, 305],
  [Orbit, 216],
  [Aperture, 296],
  [ChartSpline, 166],
  [Flower, 340],
  [Link2, 195],
  [ScanSearch, 250],
  [FileText, 260],
  [Compass, 336],
  [Network, 224],
  [Boxes, 178],
  [Atom, 275],
  [Layers, 175],
  [BookOpenText, 24],
  [ChartNoAxesColumn, 165],
  [Telescope, 310],
  [Waves, 198],
  [FileCheck2, 340],
  [Dna, 150],
  [Newspaper, 258],
  [Origami, 230],
  [ShieldCheck, 38],
  [Waypoints, 201],
] as const
function mark(person: Participant) {
  if (person.role === '个人用户') return [UserRound, 220] as const
  if (person.role === '外部 Client') return [SquareTerminal, 195] as const
  let hash = 0
  for (const c of person.name) hash = (31 * hash + c.codePointAt(0)!) >>> 0
  return marks[hash % marks.length]
}

export function Avatar({ person, small = false }: { person: Participant; small?: boolean }) {
  const [Icon, hue] = mark(person)
  const [failed, fail] = useState<string>()
  const url = person.iconUrl
  return (
    <span
      style={{ '--hue': hue } as CSSProperties}
      aria-hidden="true"
      className={cn(
        'hive-avatar inline-grid shrink-0 place-items-center',
        small ? 'size-8 rounded-[10px]' : 'size-12 rounded-2xl',
      )}
    >
      {url && url !== failed ? (
        <img
          alt=""
          src={url}
          referrerPolicy="no-referrer"
          onError={() => fail(url)}
          className="size-full rounded-[inherit] object-contain"
        />
      ) : (
        <Icon size={small ? 18 : 30} strokeWidth={small ? 1.8 : 2.1} />
      )}
    </span>
  )
}

const hex =
  'M 34 4 Q 40 0.6 46 4 L 70 18 Q 76 21.5 76 28.5 V 57.5 Q 76 64.5 70 68 L 46 82 Q 40 85.4 34 82 L 10 68 Q 4 64.5 4 57.5 V 28.5 Q 4 21.5 10 18 Z'

export function ParticipantNode({ data, selected, dragging }: NodeProps<CardNode>) {
  const t = useT()
  const small = useStore((s) => s.transform[2] < 0.76)
  return (
    <div
      className={cn('hive-node', data.dim && 'opacity-50', dragging && 'is-dragging')}
      data-active={data.focus ?? (selected || data.highlight ? '相关' : undefined)}
      data-running={data.running || undefined}
    >
      <Handle type="target" position={Position.Left} className="opacity-0" />
      <div className="relative grid h-[86px] w-20 place-items-center">
        <svg
          aria-hidden="true"
          viewBox="0 0 80 86"
          className="hive-shell absolute inset-0 size-full overflow-visible"
        >
          <path d={hex} className="hive-halo" />
          <path d={hex} className="hive-cell" />
          {data.burst && (
            <path
              d={hex}
              key={data.burst.id}
              className="hive-burst"
              opacity={0}
              fill="none"
              style={{
                animationDelay: (data.burst.delay ?? 0) + 'ms',
                stroke: data.burst.failed
                  ? 'var(--destructive)'
                  : data.burst.reverse
                    ? 'var(--color-teal-500)'
                    : 'var(--color-blue-500)',
              }}
            />
          )}
        </svg>
        <span className="relative">
          <Avatar person={data} />
        </span>
        {data.running && (
          <span className="hive-status absolute end-1.5 top-3 size-2.5 rounded-full border-2 border-card bg-blue-500" />
        )}
      </div>
      <span
        className={cn(
          'hive-name max-w-[152px] truncate rounded-md px-1 text-center font-medium',
          small ? 'text-[19px] leading-5' : 'text-[13px] leading-5',
        )}
      >
        {data.name}
      </span>
      <span className="sr-only">{t(data.role)}</span>
      <Handle type="source" position={Position.Right} className="opacity-0" />
    </div>
  )
}
