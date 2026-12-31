import { useT } from '@/i18n'
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ChevronDown, CircleAlert, CornerDownRight, LoaderCircle } from 'lucide-react'
import { TaskState } from '@a2a-js/sdk'
import { diagnostics } from '@shunhua/contracts'
import { A2AArtifact, A2AMessage, ArtifactMetadata, TaskStatus } from '@/components/a2a/display'
import { inProgress, replyContent } from '@/lib/a2a/protocol'
import { cn } from '@/lib/utils'
import { AgentIcon } from '../card-info'
import type { Turn, Exchange, Connection } from './use-playground'
import { answeredQuestions, turnKey } from './replay'
import { TurnTimeContext } from './locator'
import { CallDetails, BodyNotice } from './call-details'

export const ConversationAgent = createContext<{ name: string; iconUrl?: string } | null>(null)

function ErrorMessage({ error }: { error: NonNullable<Exchange['error']> }) {
  const t = useT()
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-lg bg-destructive/5 p-3 text-sm text-destructive [overflow-wrap:anywhere]"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      {typeof error === 'string' ? t(error) : error.message}
    </p>
  )
}

function TimedMessage({
  id,
  reply,
  children,
}: {
  id?: string
  reply?: boolean
  children: ReactNode
}) {
  const t = useT()
  const timeline = useContext(TurnTimeContext)
  const key = id + (reply ? '/2' : '/1')
  const at = timeline?.time(key)
  const active = timeline?.active === key
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active && ref.current?.clientHeight) ref.current.scrollIntoView({ block: 'nearest' })
  }, [active])
  if (!timeline || !id || !at) return children
  return (
    <div
      ref={ref}
      aria-current={active ? 'step' : undefined}
      className="flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg px-1 py-0.5 hover:bg-muted/40 aria-[current=step]:bg-blue-500/[.075] aria-[current=step]:ring-1 aria-[current=step]:ring-blue-500/35"
      onClick={(e) => {
        if (
          (e.target as Element).closest(
            'a,button,textarea,input,summary,select,[role="button"],[data-call-details]',
          ) ||
          window.getSelection()?.toString()
        )
          return
        timeline.seek(key)
      }}
    >
      {children}
      <button
        type="button"
        onClick={() => timeline.seek(key)}
        title={t('定位到此事件')}
        aria-label={reply ? t('定位到响应') : t('定位到请求')}
        className={
          'min-h-6 w-fit cursor-pointer text-[11px] tabular-nums text-muted-foreground hover:text-link ' +
          (reply ? '' : 'self-end')
        }
      >
        {at}
      </button>
    </div>
  )
}

type TurnProps = {
  turn: Turn
  answered: boolean
  connection?: Connection
  taskActions?: ReactNode
}

export function ConversationTurns({
  turns,
  connection,
  taskActions,
}: Pick<TurnProps, 'connection' | 'taskActions'> & { turns: Turn[] }) {
  const answered = answeredQuestions(turns)
  return turns.map((turn, index) => (
    <ConversationTurn
      key={turnKey(turn)}
      turn={turn}
      answered={answered.has(turn)}
      connection={index === turns.length - 1 ? connection : undefined}
      taskActions={index === turns.length - 1 ? taskActions : undefined}
    />
  ))
}

function ConversationTurn(props: TurnProps) {
  const { turn } = props
  const { message, calls } = turn
  const timeline = useContext(TurnTimeContext)
  const id = calls[0]?.invocationId
  const received = calls[0]?.frames.length || calls[0]?.error || !message
  return (
    <article className="group/turn flex min-w-0 flex-col gap-4 py-5 not-first:border-t">
      {(message || timeline) && (
        <TimedMessage id={id}>
          {message ? <A2AMessage message={message} /> : <BodyNotice call={calls[0]} />}
        </TimedMessage>
      )}
      <TimedMessage id={received ? id : undefined} reply>
        <Response {...props} />
      </TimedMessage>
    </article>
  )
}

function ReplyStatus({ turn: { reply, calls }, connection, answered }: TurnProps) {
  const t = useT()
  const state = reply.state
  const requesting = connection === 'sending' || (connection === 'running' && !inProgress(state))
  if (requesting && !calls[0]?.frames.length)
    return (
      <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <LoaderCircle className="size-3.5 motion-safe:animate-spin" />
        {connection === 'sending' ? t('正在请求…') : t('后台执行中…')}
      </span>
    )
  if (state === TaskState.TASK_STATE_INPUT_REQUIRED && !connection) {
    if (!answered) return null
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <CornerDownRight className="size-3.5" /> {t('已回复')}
      </span>
    )
  }
  if (!state) return null
  return <TaskStatus state={state} variant={connection === 'unknown' ? 'last' : 'reply'} />
}

function Response({ turn, connection, taskActions, answered }: TurnProps) {
  const t = useT()
  const { reply, calls } = turn
  const agent = useContext(ConversationAgent)
  const timeline = useContext(TurnTimeContext)
  const [open, setOpen] = useState(false)
  const [showUpdates, setShowUpdates] = useState(false)
  const id = useId()
  const { messages, updates } = replyContent(reply)
  const question = reply.state === TaskState.TASK_STATE_INPUT_REQUIRED && connection === 'idle'
  const failed =
    reply.state === TaskState.TASK_STATE_FAILED || reply.state === TaskState.TASK_STATE_REJECTED
  const done = reply.state === TaskState.TASK_STATE_COMPLETED
  const latest = inProgress(reply.state) && connection !== 'unknown' ? updates.at(-1) : undefined
  const previous = latest ? updates.slice(0, -1) : updates
  const error = calls.at(-1)?.error
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {!turn.message && !timeline ? (
          <BodyNotice call={calls[0]} />
        ) : (
          agent && (
            <>
              <AgentIcon name={agent.name} url={agent.iconUrl} small />
              <span className="max-w-[45%] truncate font-medium" title={agent.name}>
                {agent.name}
              </span>
            </>
          )
        )}
        <ReplyStatus turn={turn} connection={connection} answered={answered} />
        {previous.length > 0 && (
          <button
            type="button"
            aria-expanded={showUpdates}
            aria-controls={id + '-updates'}
            className="inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => setShowUpdates(!showUpdates)}
          >
            {t('执行过程')} · {previous.length}
            <ChevronDown size={14} className={showUpdates ? 'rotate-180' : undefined} />
          </button>
        )}
        <button
          type="button"
          className={cn(
            'ms-auto inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground',
            !connection &&
              turn.message &&
              !open &&
              'opacity-0 transition-opacity group-hover/turn:opacity-100 group-focus-within/turn:opacity-100 pointer-coarse:opacity-100',
          )}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {question ? t('任务详情') : t('调用详情')}
          <ChevronDown size={14} className={open ? 'rotate-180' : undefined} />
        </button>
      </div>
      <div id={id} hidden={!open} data-call-details="">
        {open && (
          <CallDetails calls={calls}>
            {taskActions}
            {reply.artifacts.map((artifact) => (
              <ArtifactMetadata
                key={artifact.artifactId}
                artifact={artifact}
                label={artifact.name || artifact.artifactId}
              />
            ))}
          </CallDetails>
        )}
      </div>
      {previous.length > 0 && (
        <ol id={id + '-updates'} hidden={!showUpdates} className="ms-2.5 space-y-2 border-s ps-4">
          {showUpdates &&
            previous.map((message, i) => (
              <li
                key={message.messageId || i}
                className="relative [&_.is-assistant>div]:text-[13px] [&_.is-assistant>div]:text-muted-foreground"
              >
                <span
                  aria-hidden
                  className="absolute top-2 -start-5 size-2 rounded-full border border-background bg-muted-foreground/60"
                />
                <A2AMessage message={message} />
              </li>
            ))}
        </ol>
      )}
      {latest && <A2AMessage message={latest} />}
      {messages.length > 0 && (
        <div
          className={cn(
            'flex min-w-0 flex-col gap-3',
            question && 'rounded-lg border-s-2 border-amber-500 bg-amber-500/[.07] px-4 py-3',
            failed && 'rounded-lg border-s-2 border-destructive bg-destructive/5 px-4 py-3',
          )}
        >
          {messages.map((msg, i) => (
            <A2AMessage key={msg.messageId || i} message={msg} />
          ))}
        </div>
      )}
      {reply.artifacts.map((artifact) => (
        <A2AArtifact
          key={artifact.artifactId}
          artifact={artifact}
          progress={reply.progress[artifact.artifactId]}
        />
      ))}
      {done && !messages.length && !reply.artifacts.length && calls.every((c) => c.request) && (
        <p className="text-sm text-muted-foreground">{t('任务已完成，服务没有返回正文或产物。')}</p>
      )}
      {failed && !messages.length && !error && <ErrorMessage error={diagnostics.TASK} />}
      {error && <ErrorMessage error={error} />}
    </div>
  )
}
