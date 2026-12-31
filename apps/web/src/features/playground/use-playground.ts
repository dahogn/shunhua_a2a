import { LocalizedError, type Message as Label } from '../../i18n'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { TaskState, type Message, type Part } from '@a2a-js/sdk'
import { A2A_ERROR_CODE as codes } from '@a2a-js/sdk/errors'
import { rpcBodyLimit } from '@shunhua/contracts'
import { request } from '@/lib/api'
import { useExpiry } from '@/hooks/use-expiry'
import {
  disconnected,
  empty,
  isStream,
  messageRequest,
  pending,
  ProtocolError,
  receive,
  responses,
  taskRequest,
  type Reply,
  type Rpc,
} from '@/lib/a2a/protocol'
import { tooLarge } from './inputs'
import {
  appendHistory,
  expireTurns,
  historyCursor,
  initialReply,
  nextExpiry,
  refreshTurns,
  replay,
  type HistoryDelta,
  type HistoryPage,
  type SavedCall,
} from './replay'

export type Connection = HistoryPage['execution'] | 'sending' | 'streaming'
const working = (r: Reply) => pending(r) && r.state !== TaskState.TASK_STATE_AUTH_REQUIRED
const openTask = (r: Reply) => pending(r) || r.state === TaskState.TASK_STATE_INPUT_REQUIRED
export type Exchange = {
  request?: Rpc
  frames: string[]
  error?: Label | Error
  invocationId?: string
  stored?: SavedCall
}
export type Turn = { message?: Message; reply: Reply; calls: Exchange[] }

export function usePlayground(
  path: string,
  streaming: boolean,
  history: HistoryPage | undefined,
  onSaved: (id?: string) => void,
  canReadBody = true,
) {
  const id = useRef(history?.id)
  const etag = useRef(history?.etag)
  const [turns, setTurns] = useState<Turn[]>(() => (history ? replay(history) : []))
  const [connection, setConnection] = useState<Connection>(history?.execution ?? 'idle')
  const [syncFailed, setSyncFailed] = useState(false)
  const [canceling, setCanceling] = useState(false)
  // 原流和取消请求可能在 React 下一次渲染之前各收到一帧，始终基于最新结果归并。
  const latest = useRef(turns)
  const main = useRef<AbortController | null>(null)
  const released = useRef(false)
  const cancelRequest = useRef<AbortController | null>(null)

  // 最新一页可同时含回看的历史和当前接收的消息。移除到期帧时不能重置正在进行的请求。
  const deadline = nextExpiry(turns)
  const due = useExpiry(deadline)
  useLayoutEffect(() => {
    if (!due) return
    etag.current = undefined
    latest.current = expireTurns(latest.current)
    setTurns(latest.current)
  }, [deadline, due])

  useEffect(() => {
    return () => {
      main.current?.abort()
      cancelRequest.current?.abort()
      main.current = cancelRequest.current = null
    }
  }, [])

  // 页面只读平台会话。任务恢复和订阅由服务端统一处理。
  const refreshList = useEffectEvent(() => onSaved())
  useEffect(() => {
    const current = id.current
    if (connection !== 'running' || !current || canceling) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    async function sync() {
      try {
        const known = etag.current
        const after = known ? historyCursor(latest.current) : undefined
        const query = after ? '?after=' + after : ''
        const response = await request(
          path + '/playground/conversations/' + current + query,
          'GET',
          undefined,
          {
            headers: known ? { 'If-None-Match': known } : {},
            signal,
          },
        )
        const page: HistoryPage | HistoryDelta | null =
          response.status === 304 ? null : await response.json()
        if (signal.aborted || cancelRequest.current) return
        if (page) {
          if (page.id !== current) throw new Error('Unexpected conversation')
          const next =
            'append' in page
              ? known &&
                etag.current === known &&
                after === page.after &&
                appendHistory(latest.current, page)
              : refreshTurns(latest.current, page)
          if (!next) {
            // 本地到期或请求基准发生变化，立即改用一次不带条件的读取。
            if (!known) throw new Error('Unexpected conversation delta')
            etag.current = undefined
            timer = window.setTimeout(sync, 0)
            return
          }
          latest.current = next
          etag.current = response.headers.get('ETag') ?? undefined
          setTurns(next)
          setConnection(page.execution)
        }
        setSyncFailed(false)
        if (page && page.execution !== 'running') return refreshList()
        timer = window.setTimeout(sync, 1500)
      } catch {
        if (signal.aborted) return
        etag.current = undefined
        setSyncFailed(true)
        refreshList()
        timer = window.setTimeout(sync, 4000)
      }
    }
    timer = window.setTimeout(sync, 1000)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [path, connection, canceling])

  async function run(rpc: Rpc, message?: Message, restoreDraft?: () => void) {
    const cancel = rpc.method === 'CancelTask'
    const stream = isStream(rpc)
    const slot = cancel ? cancelRequest : main
    const controller = new AbortController()
    etag.current = undefined
    if (!cancel) {
      main.current?.abort()
      released.current = false
    }
    slot.current = controller
    if (cancel) setCanceling(true)
    else setConnection('sending')

    if (message) {
      const reply = initialReply(message)
      latest.current = [...latest.current, { message, reply, calls: [] }]
    }
    const last = () => latest.current.at(-1)!
    const index = last().calls.length
    let call: Exchange = { request: rpc, frames: [] }
    function render(reply: Reply) {
      const calls = [...last().calls]
      calls[index] = call
      latest.current = latest.current.with(-1, { ...last(), reply, calls })
      setTurns(latest.current)
    }
    render(last().reply)

    // 接收与关闭分别检查所属请求，防止旧对话的延迟响应改写新状态。
    let end: Connection = 'idle'
    try {
      for await (const data of responses(path, rpc, controller.signal, {
        id: id.current,
        attached: (value, invocationId) => {
          if (slot.current !== controller) return
          call = { ...call, invocationId }
          render(last().reply)
          // 仅首次获得会话 ID 时通知外层切换观测范围。
          if (!id.current) {
            id.current = value
            onSaved(value)
          }
        },
      })) {
        if (slot.current !== controller) return
        call = { ...call, frames: [...call.frames, data] }
        const previous = last().reply
        const reply = receive(previous, rpc, data, call.frames.length === 1)
        if (cancel) {
          // 并发原流可能先到达终态，取消回执不能把任务重置为执行中。
          if (!openTask(previous) || openTask(reply)) {
            if (openTask(previous)) call = { ...call, error: '服务尚未确认取消，任务仍可能运行。' }
            render(previous)
            continue
          }
          main.current?.abort()
          main.current = null
          setConnection('idle')
        }
        render(reply)
        if (stream) {
          // 中断态可立即续答，原流等服务自然关闭或下一次操作时再断开。
          released.current = !working(reply)
          setConnection(released.current ? 'idle' : 'streaming')
        }
      }
      if (!cancel && working(last().reply) && canReadBody) end = 'running'
    } catch (error) {
      if (slot.current !== controller) return
      // 只接受与本次请求匹配的网关确认。已投递或无法确认时，不把原内容放回发送框。
      const unsent = message && error instanceof ProtocolError && error.notForwarded
      if (unsent) restoreDraft?.()
      else if (id.current && canReadBody && (!message || call.invocationId)) end = 'running'
      else if (
        message ||
        error instanceof TypeError ||
        (id.current && !(error instanceof ProtocolError))
      )
        end = 'unknown'
      call = {
        ...call,
        error:
          !unsent && error instanceof ProtocolError && error.code === codes.TASK_NOT_FOUND
            ? '远端任务不存在或无权访问。可重试查询或新建对话。'
            : error instanceof Error && !(error instanceof TypeError)
              ? error
              : canReadBody
                ? '连接中断，请先核对历史会话。'
                : '连接中断，请先核对执行结果。',
      }
      // 提前结束解码时也要释放流连接。
      controller.abort()
      render(cancel ? last().reply : disconnected(last().reply))
    } finally {
      if (slot.current === controller) {
        onSaved()
        slot.current = null
        if (cancel) setCanceling(false)
        else setConnection(end)
      }
    }
  }

  function send(parts: Part[], restoreDraft: () => void) {
    const previous = latest.current.at(-1)?.reply ?? empty
    if (
      connection === 'running' ||
      connection === 'unknown' ||
      (main.current && !released.current) ||
      cancelRequest.current ||
      pending(previous)
    )
      throw new LocalizedError('请等待当前任务响应。')
    const { rpc, message } = messageRequest(parts, streaming, previous)
    if (new Blob([JSON.stringify(rpc)]).size > rpcBodyLimit) throw new LocalizedError(tooLarge)
    void run(rpc, message, restoreDraft)
  }

  function task(method: 'GetTask' | 'SubscribeToTask' | 'CancelTask') {
    const previous = latest.current.at(-1)?.reply
    if (!previous?.taskId || !openTask(previous) || cancelRequest.current) return
    if (
      method !== 'CancelTask' &&
      (connection === 'running' || (main.current && !released.current))
    )
      return
    void run(taskRequest(previous.taskId, method))
  }

  const previous = turns.at(-1)?.reply ?? empty
  return {
    turns,
    send,
    connection,
    canReadBody,
    syncFailed,
    canceling,
    busy: connection === 'sending' || connection === 'streaming' || connection === 'running',
    waiting: pending(previous),
    needsInput: previous.state === TaskState.TASK_STATE_INPUT_REQUIRED,
    query: () => task('GetTask'),
    subscribe: () => task('SubscribeToTask'),
    cancel: () => task('CancelTask'),
  }
}
