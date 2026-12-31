import { useT } from '@/i18n'
import { useImperativeHandle, useMemo, useState, type Ref, type ReactNode } from 'react'
import { Background, Position, ReactFlow, useStore } from '@xyflow/react'
import { Expand, Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Pulse } from './stream'
import { graph, linkId, target, type Item } from './model'
import { ParticipantNode, type CardNode } from './nodes'
import { WireEdge, description, type Wire } from './edges'
import { height, width } from './layout'
import { wireRoutes } from './routes'
import { useLayout } from './use-layout'
import { CanvasProgress } from '../panel-loading'
import './hive.css'

const nodeTypes = { participant: ParticipantNode }
const edgeTypes = { wire: WireEdge }
const handles: CardNode['handles'] = [
  { type: 'target', position: Position.Left, x: 0, y: height / 2 },
  { type: 'source', position: Position.Right, x: width, y: height / 2 },
]
function Zoom() {
  const zoom = useStore((s) => s.transform[2])
  return <span className="w-12 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
}

export type Controls = { locate: (id: string) => void }
type Network = Pick<ReturnType<typeof graph>, 'people' | 'links'>
type DiagramProps = Network & {
  network: Network
  select: (id: string) => void
  active?: Set<string>
  event?: Item
  ref: Ref<Controls>
  pulses: Map<string, Pulse[]>
  selected: string
  message?: string
  summary: ReactNode
}

export function Diagram({
  active,
  event,
  ref,
  network,
  people,
  links,
  pulses,
  selected,
  select,
  message,
  summary,
}: DiagramProps) {
  const t = useT()
  const [hover, inspect] = useState<string>()
  const ids = useMemo(() => [...network.people.keys()], [network.people])
  const all = useMemo(() => [...network.links.values()], [network.links])
  const { flow, container, positions, change, finish, manual, framed, locate, fit } = useLayout(
    ids,
    all,
    [...people.keys()],
  )
  useImperativeHandle(ref, () => ({ locate }))
  const topology = all.map(linkId).join(' ')
  const paths = useMemo(
    () => wireRoutes(new Map(ids.map((id) => [id, positions.get(id)!])), all),
    [positions, topology],
  )
  const focus = hover && (people.has(hover) || links.has(hover)) ? hover : undefined
  const current = event && linkId(event.call)
  const subject =
    focus ?? (people.has(selected) || links.has(selected) ? selected : (current ?? selected))
  const person = people.get(subject),
    wire = links.get(subject)
  const incoming = new Set<string>(),
    outgoing = new Set<string>()
  const related = new Set<string>(),
    running = new Set<string>()
  const bursts = new Map<string, Pulse>()
  const edges: Wire[] = []
  const filtering = !!person || !!wire || !!active
  let received = 0,
    sent = 0,
    failed = 0
  for (const [id, link] of links) {
    const route = paths.get(id)
    if (!route) continue
    const source = link.caller,
      to = target(link)
    const highlight = person
      ? source === subject || to === subject
      : wire
        ? id === subject
        : active?.has(id)
    if (highlight) {
      related.add(source)
      related.add(to)
      if (to === subject) {
        received += link.total
        incoming.add(source)
      }
      if (source === subject) {
        sent += link.total
        outgoing.add(to)
      }
      failed += link.failed
    }
    if (link.running) {
      running.add(source)
      running.add(to)
    }
    const last = pulses.get(id)?.at(-1)
    if (last) {
      for (const node of [source, to])
        if ((bursts.get(node)?.time ?? 0) <= last.time) bursts.set(node, last)
    }
    const tone =
      id === current && !focus ? event?.kind : person && to === subject ? '响应' : undefined
    edges.push({
      id,
      source,
      target: to,
      type: 'wire',
      selected: !!highlight,
      focusable: false,
      zIndex: highlight ? 2 : link.running ? 1 : 0,
      data: {
        link,
        route,
        dim: filtering && !highlight,
        tone,
        reverse: !focus && id === current && event?.kind !== '请求',
        pulses: pulses.get(id) ?? [],
        select: () => select(id),
        inspect,
      },
    })
  }

  const nodes: CardNode[] = []
  for (const [id, n] of people) {
    const position = positions.get(id)
    if (!position) continue
    const hot = event && (id === event.call.caller || id === target(event.call))
    nodes.push({
      id,
      position,
      width,
      height,
      handles,
      type: 'participant',
      measured: { width, height },
      selected: selected === id,
      ariaLabel: n.name + ' · ' + t(n.role) + ' · ' + t('{{count}} 次调用', { count: n.total }),
      data: {
        ...n,
        burst: bursts.get(id),
        running: running.has(id),
        dim: filtering && !related.has(id),
        highlight: related.has(id),
        focus:
          hot && !focus ? event.kind : incoming.has(id) && !outgoing.has(id) ? '响应' : undefined,
      },
    })
  }
  return (
    <div ref={container} className="hive-stage relative min-h-0 min-w-0 flex-1 bg-muted/20">
      <ReactFlow<CardNode, Wire>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        minZoom={0.08}
        maxZoom={2}
        nodesConnectable={false}
        deleteKeyCode={null}
        elevateEdgesOnSelect={false}
        autoPanOnNodeDrag={false}
        style={{ visibility: framed || !nodes.length ? 'visible' : 'hidden' }}
        onMoveStart={(e) => {
          if (e) manual.current = true
        }}
        onNodeClick={(_, n) => select(n.id)}
        onEdgeClick={(_, e) => select(e.id)}
        onPaneClick={() => {
          inspect(undefined)
          select('')
        }}
        onNodesChange={change}
        onNodeDragStop={(_, node) => finish(node)}
        onNodeMouseEnter={(_, node) => inspect(node.id)}
        onNodeMouseLeave={() => inspect(undefined)}
        onEdgeMouseEnter={(_, edge) => inspect(edge.id)}
        onEdgeMouseLeave={() => inspect(undefined)}
      >
        <Background
          gap={22}
          size={1.25}
          color="color-mix(in srgb,var(--muted-foreground) 23%,transparent)"
        />
      </ReactFlow>
      <div
        role="status"
        className="pointer-events-none absolute top-3 left-3 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-3 rounded-lg bg-background/90 px-2 py-1 text-xs tabular-nums text-muted-foreground"
      >
        {person ? (
          <>
            <span className="max-w-44 truncate font-medium text-foreground">{person.name}</span>
            <span className="text-teal-700 dark:text-teal-400">
              {t('接收 ')}
              {received}
            </span>
            <span className="text-blue-600 dark:text-blue-400">
              {t('发起 ')}
              {sent}
            </span>
            <span className={failed ? 'text-destructive' : ''}>
              {t('{{count}} 次异常', { count: failed })}
            </span>
          </>
        ) : wire && (focus || selected === subject) ? (
          <span className="truncate text-foreground">{description(wire)}</span>
        ) : (
          <>
            {summary}
            {event && (
              <span className="truncate border-s ps-3 font-medium text-foreground @max-2xl/canvas:hidden">
                {t(event.kind)} ·{' '}
                {event.kind === '请求' ? event.call.callerName : event.call.targetName} →{' '}
                {event.kind === '请求' ? event.call.targetName : event.call.callerName}
              </span>
            )}
          </>
        )}
      </div>
      {!nodes.length && (
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-sm text-muted-foreground">
          {message ?? <CanvasProgress layout={false} />}
        </div>
      )}
      <div className="absolute bottom-3 left-3 flex items-center rounded-full border bg-background p-0.5 shadow-xs [&_button]:size-8">
        <Button
          variant="ghost"
          size="icon"
          title={t('放大')}
          aria-label={t('放大')}
          onClick={() => {
            manual.current = true
            void flow.zoomIn()
          }}
        >
          <Plus />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title={t('缩小')}
          aria-label={t('缩小')}
          onClick={() => {
            manual.current = true
            void flow.zoomOut()
          }}
        >
          <Minus />
        </Button>
        <Zoom />
        <Button
          variant="ghost"
          size="icon"
          title={t('适应视图')}
          aria-label={t('适应视图')}
          onClick={fit}
        >
          <Expand />
        </Button>
      </div>
    </div>
  )
}
