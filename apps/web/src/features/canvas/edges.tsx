import { translate } from '@/i18n'
import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react'
import type { WirePath } from './routes'
import type { Link } from './model'
import type { Pulse } from './stream'

export type Wire = Edge<
  {
    link: Link
    route: WirePath
    dim: boolean
    tone?: '请求' | '响应' | '异常'
    reverse: boolean
    select: () => void
    inspect: (id?: string) => void
    pulses: Pulse[]
  },
  'wire'
>

export function description(link: Link) {
  return (
    link.name +
    ' · ' +
    translate('{{count}} 次调用', { count: link.total }) +
    ' · ' +
    translate('{{count}} 次异常', { count: link.failed }) +
    (link.running ? translate(' · 进行中') : '')
  )
}

function Packet({ pulse, path }: { pulse: Pulse; path: string }) {
  return (
    <g
      className="hive-packet"
      pointerEvents="none"
      opacity="0"
      data-direction={pulse.reverse ? 'response' : 'request'}
      style={{
        offsetPath: path,
        animationDirection: pulse.reverse ? 'reverse' : 'normal',
        animationDelay: (pulse.delay ?? 0) + 'ms',
      }}
      fill={
        pulse.failed
          ? 'var(--destructive)'
          : pulse.reverse
            ? 'var(--color-teal-500)'
            : 'var(--color-blue-500)'
      }
    >
      <circle r="9" opacity=".2" />
      <circle r="4.5" stroke="var(--card)" strokeWidth="1.5" />
    </g>
  )
}

export function WireEdge({ data, selected, id }: EdgeProps<Wire>) {
  const { link, route, dim, select, inspect, pulses, tone, reverse } = data!
  const color =
    tone === '异常'
      ? 'var(--destructive)'
      : tone === '响应'
        ? 'var(--color-teal-500)'
        : selected || link.running
          ? 'var(--color-blue-500)'
          : 'var(--color-slate-400)'
  const opacity = dim ? 0.18 : selected ? 1 : link.running ? 0.78 : 0.5
  const motionPath = 'path("' + route.path + '")'
  return (
    <>
      <g opacity={opacity} className="transition-opacity">
        {selected && (
          <path
            d={route.path}
            stroke="var(--background)"
            fill="none"
            strokeWidth={6}
            strokeOpacity={0.85}
            pointerEvents="none"
          />
        )}
        <BaseEdge
          path={route.path}
          pathLength={1}
          interactionWidth={17}
          style={{
            stroke: color,
            strokeWidth: selected ? 2.4 : link.running ? 2 : 1.35,
            strokeLinecap: 'round',
          }}
        />
      </g>
      <g opacity={dim ? 0.3 : 1}>
        {pulses.map((p) => (
          <Packet key={p.id} pulse={p} path={motionPath} />
        ))}
      </g>
      <EdgeLabelRenderer>
        <button
          type="button"
          aria-label={description(link)}
          onClick={select}
          onPointerEnter={() => inspect(id)}
          onPointerLeave={() => inspect()}
          onFocus={() => inspect(id)}
          onBlur={() => inspect()}
          style={{
            offsetPath: motionPath,
            offsetDistance: route.arrow * 100 + '%',
            color,
            opacity,
          }}
          className="hive-arrow nodrag nopan pointer-events-auto absolute top-0 left-0 grid size-6 cursor-pointer place-items-center rounded-full transition-opacity focus-visible:outline-2 focus-visible:outline-ring"
        >
          <svg
            viewBox="0 0 10 12"
            aria-hidden="true"
            className="h-3 w-2.5 fill-current"
            style={{
              transform:
                (reverse ? 'rotate(180deg) ' : '') + (selected || link.running ? '' : 'scale(.72)'),
            }}
          >
            <path d="M1 1 L10 6 L1 11 L3 6 Z" />
          </svg>
        </button>
      </EdgeLabelRenderer>
    </>
  )
}
