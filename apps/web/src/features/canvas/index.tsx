import { useT } from '@/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import '@xyflow/react/dist/style.css'
import { Group, Panel, Separator, usePanelRef } from 'react-resizable-panels'
import { PanelRightOpen } from 'lucide-react'
import type { AgentSummary, Invocation, Space } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { InteractionPanel, type Chat, type Mode } from './interaction-panel'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  business,
  graph,
  linkId,
  messages,
  type Filter,
  type Item,
  type Kind,
  type Range,
  type TimeWindow,
  type View,
} from './model'
import { Diagram, type Controls } from './diagram'
import { SearchNodes } from './toolbar'
import { clock, covers } from './time'
import { TurnTimeContext, type InvocationFocus } from '../playground/locator'
import { Timeline } from './timeline'
import { Feed } from './feed'
import { useStream, visiblePulses } from './stream'
import { usePlayer } from './use-player'
import type { FrameTarget } from './playback'

type Props = { viewer: string; space: Space; focus?: InvocationFocus }
function focusFilter(id: string): Filter {
  return { key: 'call:' + id, label: '定位的调用' }
}
function initialRange(focus?: Pick<Invocation, 'startedAt' | 'finishedAt'>): Range {
  const now = Date.now()
  const start = focus ? Date.parse(focus.startedAt) : now
  if (focus && now - start > 3600000) {
    const end = focus.finishedAt && Date.parse(focus.finishedAt) + 60000
    return {
      from: start - 60000,
      to: end && end < now ? end : undefined,
    }
  }
  return { from: now - 3600000 }
}

function replayTarget(focus?: InvocationFocus): FrameTarget | undefined {
  if (focus?.replay) return { id: focus.id, replay: focus.replay, complete: !!focus.finishedAt }
}

export default function Canvas({ space, viewer, focus }: Props) {
  const t = useT()
  const [root, setRoot] = useState(() => initialRange(focus))
  const [selection, setSelection] = useState<TimeWindow>()
  const [review, setReview] = useState<TimeWindow>()
  const range = selection ?? review ?? root
  // 在已有快照中框选只做本地过滤。探索到窗口外才需要请求新的通信详情。
  const source = review ?? (selection && !covers(root, selection) ? selection : root)
  const autoRange = useRef(!focus)
  const [destination, setDestination] = useState<Item | FrameTarget | string | number | undefined>(
    () => replayTarget(focus),
  )
  const [view, setView] = useState<View>(
    focus && (focus.replay || !business(focus.method)) ? '协议视图' : '业务视图',
  )

  const [filter, select] = useState<Filter | undefined>(focus ? focusFilter(focus.id) : undefined)
  const [kind, changeKind] = useState<Kind>('全部')
  const [hover, point] = useState<Item>()
  const panel = usePanelRef()
  const controls = useRef<Controls>(null)
  const [collapsed, collapse] = useState(false)
  const [mode, setMode] = useState<Mode>(focus ? '通信记录' : '对话')
  const [chat, setChat] = useState<Chat | undefined>(() =>
    focus?.personalConversation
      ? { target: focus.targetId, ...focus.personalConversation }
      : undefined,
  )
  const [generation, setGeneration] = useState(0)
  const [personal, setPersonal] = useState(!!focus?.personalConversation)
  const [mobile, setMobile] = useState(() => window.innerWidth < 1024)
  const panelSize = mobile ? '38%' : '31%'
  useEffect(() => {
    if (panel.current && !panel.current.isCollapsed()) panel.current.resize(panelSize)
  }, [panel, panelSize])
  useEffect(() => {
    const media = matchMedia('(width < 1024px)')
    const resize = () => setMobile(media.matches)
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const scope = personal ? chat?.id : undefined
  const { distribution, pulses, loaded, now, status, hidden, pending } = useStream(
    space.id,
    viewer,
    source,
    view,
    scope,
    () => {
      playback.reset()
      setDestination(undefined)
      choose()
    },
  )
  const playback = usePlayer(distribution, pending ?? range, now, loaded, () => {
    if (filter || kind !== '全部' || hover) choose()
    if (!collapsed && mode !== '通信记录' && (!chat || mode !== '对话')) show('通信记录')
  })
  const player = {
    ...playback,
    reset() {
      setReview(undefined)
      setDestination(undefined)
      playback.reset()
    },
  }
  const live = range.to === undefined && !player.cursor
  const { entries, past, participants } = player
  const { chatEvents, thread } = useMemo(() => {
    const thread = new Map(
      player.calls.filter((call) => call.conversationId === chat?.id).map((c) => [c.id, c]),
    )
    const turns = [...thread.values()].filter((c) => !c.parentInvocationId)
    return {
      chatEvents: new Map(messages(turns, undefined, '全部').map((item) => [item.key, item])),
      thread,
    }
  }, [player.calls, chat?.id])
  function activeTurn() {
    if (!player.event) return
    let call = thread.get(player.event.call.id)
    if (!call?.parentInvocationId) return player.event.key
    // 下游执行期间，对话面板对应已核验的入口消息。
    for (let depth = 0; call?.parentInvocationId && depth < thread.size; depth++)
      call = thread.get(call.parentInvocationId)
    return call && !call.parentInvocationId ? call.id + '/1' : undefined
  }
  const recent = useMemo(() => visiblePulses(pulses, entries), [pulses, entries])
  const catalog = useQuery({
    queryKey: ['catalog', viewer, space.id, ''],
    queryFn: () => api<AgentSummary[]>('spaces/' + space.id + '/agents'),
    staleTime: 60000,
    gcTime: 0,
  })
  const icons = useMemo(
    () =>
      new Map(
        catalog.data?.flatMap((agent) =>
          agent.iconUrl ? [['agent:' + agent.id, agent.iconUrl] as const] : [],
        ),
      ),
    [catalog.data],
  )
  const network = useMemo(() => graph(participants, icons), [participants, icons])
  const { calls, people, links, errors } = useMemo(
    () => (past === entries && entries.size === participants.size ? network : graph(past, icons)),
    [entries, participants, network, past, icons],
  )
  const rows = useMemo(() => messages(calls, filter, kind), [calls, filter, kind])
  const feedFilter = filter?.key.startsWith('call:')
    ? {
        ...filter,
        label: rows.some((row) => 'call:' + row.call.id !== filter.key)
          ? t('定位的调用及下游')
          : t('定位的调用'),
      }
    : filter
  const active = useMemo(
    () => (filter || kind !== '全部' ? new Set(rows.map((r) => linkId(r.call))) : undefined),
    [filter, kind, rows],
  )
  const key = range.from + '/' + range.to + '/' + (scope ?? '')
  function change(next: Range) {
    setRoot(next)
    setSelection(undefined)
    player.reset()
  }
  function jump(item: Item) {
    choose()
    const at = Date.parse(item.at)
    if (at >= range.from && at < (range.to ?? Infinity) && player.locate(item)) return
    // 回复可能晚于观察终点，定位时覆盖从发起到回复的整次调用。
    change({
      from: Math.min(range.from, Date.parse(item.call.startedAt)),
      to: range.to === undefined ? undefined : Math.max(range.to, at + 1),
    })
    setDestination(item)
  }
  useEffect(() => {
    if (destination === undefined || !loaded) return
    if (destination === 'play') player.toggle()
    else if (typeof destination === 'number') player.seek(destination)
    else {
      const item = typeof destination === 'string' ? chatEvents.get(destination) : destination
      // 同一画布内可能先读到详情，再收到对应的 SSE 通知。保留目标直到该帧到达。
      if (item && !player.locate(item) && 'replay' in item && range.to === undefined) return
    }
    setDestination(undefined)
  }, [destination, loaded, chatEvents, player.events, range.to])
  function choose(next?: Filter) {
    select(next)
    changeKind('全部')
    point(undefined)
    if (next) show('通信记录')
  }
  function show(next: Mode) {
    point(undefined)
    setMode(next)
    panel.current?.expand()
  }
  function followSession(next?: Chat) {
    // 仅在默认观察范围下跟随历史。用户指定的时段可用于跨会话对照。
    if (!autoRange.current || !next?.history) return
    if (range.to === undefined && Date.parse(next.history.startedAt) >= range.from) return
    change(initialRange(next.history))
  }
  function openChat(next?: Chat) {
    if (!next || next.id !== chat?.id) {
      player.reset()
      setGeneration((value) => value + 1)
      setChat(next)
      if (!next) setPersonal(false)
      if (personal) {
        choose()
        followSession(next)
      }
    }
    show('对话')
  }
  function created(next: Chat) {
    setChat(next)
    setPersonal(true)
    choose()
    if (range.to !== undefined) autoRange.current = true
    change(range.to === undefined ? range : initialRange())
  }
  function pick(id: string) {
    if (id) player.pause()
    const item = people.get(id) ?? links.get(id)
    choose(item ? { key: id, label: item.name } : undefined)
  }
  function locate(call: InvocationFocus) {
    player.reset()
    autoRange.current = false
    // 关联页可进入当前会话之外的可见调用。个人会话归属只从授权快照取得。
    if (scope && !thread.has(call.id)) setPersonal(false)
    const next = selection ?? root
    const start = Date.parse(call.startedAt)
    const end = call.replay ? (call.finishedAt ? Date.parse(call.finishedAt) : Date.now()) : start
    if (start < next.from || (next.to !== undefined && end >= next.to)) change(initialRange(call))
    if (call.replay || !business(call.method)) setView('协议视图')
    choose(focusFilter(call.id))
    setDestination(replayTarget(call))
  }
  function time(next: Range) {
    autoRange.current = false
    choose()
    change(next)
  }
  function inspectTime(value?: TimeWindow, play = false) {
    autoRange.current = false
    choose()
    setReview(undefined)
    if (value && !play) player.park()
    else player.reset()
    setSelection(value)
    setDestination(play ? 'play' : undefined)
    if (value) show('通信记录')
  }
  function seek(at: number, viewport: TimeWindow) {
    // 在已订阅时段外单击时，临时读取当前视野的事件，退出后恢复原订阅。
    if (!selection && !covers(source, viewport)) {
      player.reset()
      setReview(viewport)
      setDestination(at)
    } else player.seek(at)
  }
  return (
    <section className="sh-enter flex h-[calc(100dvh-4rem)] min-h-96 flex-col bg-background max-md:h-[calc(100dvh-11rem)]">
      <div className="min-h-0 flex-1">
        <Group orientation={mobile ? 'vertical' : 'horizontal'}>
          <Panel minSize={mobile ? '35%' : 360}>
            <div className="@container/canvas flex h-full flex-col">
              <header className="flex h-12 shrink-0 items-center gap-1 border-b px-2 max-lg:h-10 @3xl/canvas:gap-2 @3xl/canvas:px-4">
                <Select
                  value={view}
                  onValueChange={(value: View) => {
                    choose()
                    player.reset()
                    setView(value)
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label={t('拓扑视图')}
                    title={view === '业务视图' ? t('仅统计发送消息的调用') : t('显示全部网关调用')}
                    className="shrink-0 @max-lg/canvas:gap-0.5 @max-lg/canvas:px-1.5 @max-lg/canvas:text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="业务视图">{t('业务视图')}</SelectItem>
                    <SelectItem value="协议视图">{t('协议视图')}</SelectItem>
                  </SelectContent>
                </Select>
                <span
                  className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
                  role="status"
                >
                  {(status && t(status)) ||
                    (pending && t('正在加载…')) ||
                    (loaded &&
                      (live ? (
                        <>
                          <i className="size-2 rounded-full bg-emerald-500" />
                          <span className="@max-2xl/canvas:sr-only">{t('实时更新')}</span>
                        </>
                      ) : (
                        <span className="text-blue-600 dark:text-blue-400 @max-lg/canvas:sr-only">
                          {player.playing
                            ? t('回放中')
                            : player.cursor
                              ? player.cursor.index === player.events.length - 1
                                ? t('回放结束')
                                : t('已暂停')
                              : t('历史范围')}
                        </span>
                      )))}
                </span>
                <div className="ms-auto" />
                <SearchNodes
                  people={people}
                  select={(id) => {
                    pick(id)
                    controls.current?.locate(id)
                  }}
                />
                {collapsed && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('展开面板')}
                    title={t('展开面板')}
                    onClick={() => panel.current?.expand()}
                  >
                    <PanelRightOpen />
                  </Button>
                )}
              </header>
              <div className="relative flex min-h-0 flex-1 flex-col">
                {chat && (
                  <div className="absolute end-3 bottom-3 z-10 flex h-10 items-center gap-0.5 rounded-full border bg-background p-1 shadow-xs">
                    {[t('整个空间'), t('当前会话')].map((label, i) => (
                      <Button
                        key={label}
                        size="sm"
                        className="h-7 text-xs @max-sm/canvas:px-1.5"
                        aria-pressed={personal === !!i}
                        variant={personal === !!i ? 'secondary' : 'ghost'}
                        onClick={() => {
                          player.reset()
                          setPersonal(!!i)
                          if (i) followSession(chat)
                          choose()
                        }}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                )}
                <ReactFlowProvider>
                  <Diagram
                    ref={controls}
                    people={people}
                    links={links}
                    network={network}
                    event={player.event}
                    pulses={live ? recent : player.pulses}
                    active={hover && !player.playing ? new Set([linkId(hover.call)]) : active}
                    selected={filter?.key ?? ''}
                    select={pick}
                    message={
                      !loaded
                        ? status
                          ? t(status)
                          : undefined
                        : player.cursor
                          ? t('该时刻之前暂无通信')
                          : hidden && !selection
                            ? t('暂无业务调用，可切换到协议视图')
                            : live
                              ? t('等待新的调用')
                              : t('所选时段暂无调用')
                    }
                    summary={
                      loaded && (
                        <>
                          <span>{t('{{count}} 个节点', { count: people.size })}</span>
                          <span>{t('{{count}} 条连线', { count: links.size })}</span>
                          <span>{t('{{count}} 次调用', { count: calls.length })}</span>
                          <span className={errors ? 'text-destructive' : ''}>
                            {t('{{count}} 次异常', { count: errors })}
                          </span>
                        </>
                      )
                    }
                  />
                </ReactFlowProvider>
              </div>
              <Timeline
                key={root.from + '/' + root.to}
                space={space.id}
                viewer={viewer}
                view={view}
                conversation={scope}
                root={root}
                source={pending ?? source}
                loaded={loaded}
                player={player}
                now={now}
                change={time}
                live={() => time(root.to === undefined ? root : initialRange())}
                selection={selection}
                select={inspectTime}
                seek={seek}
              />
            </div>
          </Panel>
          <Separator
            aria-label={t('调整交互面板大小')}
            className="bg-border hover:bg-blue-500 focus-visible:bg-blue-500 aria-[orientation=vertical]:w-px aria-[orientation=horizontal]:h-px"
          />
          <Panel
            panelRef={panel}
            collapsible
            defaultSize={panelSize}
            minSize={mobile ? '30%' : 320}
            maxSize="65%"
            onResize={(s) => collapse(s.inPixels === 0)}
          >
            <TurnTimeContext
              value={{
                active: activeTurn(),
                time: (key) => {
                  const item = chatEvents.get(key)
                  if (item) return clock(Date.parse(item.at), 0)
                  if (loaded && chat?.history) return t('定位到会话时段')
                },
                seek: (key) => {
                  const item = chatEvents.get(key)
                  if (item) jump(item)
                  else if (chat?.history) {
                    choose()
                    change(initialRange(chat.history))
                    setDestination(key)
                  }
                },
              }}
            >
              <InteractionPanel
                space={space.id}
                viewer={viewer}
                mode={mode}
                change={show}
                current={chat}
                generation={generation}
                open={openChat}
                created={created}
                collapse={() => {
                  point(undefined)
                  panel.current?.collapse()
                }}
              >
                <Feed
                  key={key + view + (status === '订阅已关闭' ? '/revoked' : '')}
                  spaceId={space.id}
                  viewer={viewer}
                  people={network.people}
                  rows={rows}
                  playing={player.playing}
                  event={player.event}
                  replay={!!player.cursor}
                  seek={(item) => jump(item)}
                  loading={!loaded && !status}
                  kind={kind}
                  filter={feedFilter}
                  live={live}
                  changeKind={(k) => {
                    player.pause()
                    changeKind(k)
                    point(undefined)
                  }}
                  select={(next) => {
                    player.pause()
                    choose(next)
                  }}
                  locate={locate}
                  hover={point}
                />
              </InteractionPanel>
            </TurnTimeContext>
          </Panel>
        </Group>
      </div>
    </section>
  )
}
