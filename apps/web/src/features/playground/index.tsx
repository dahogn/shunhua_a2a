import { useT } from '@/i18n'
// Adapted from shadcn-admin Chats, Copyright (c) 2024 Sat Naing (MIT, apps/web/LICENSE).
import { useState } from 'react'
import { createPortal } from 'react-dom'
import * as Popover from '@radix-ui/react-popover'
import { CircleAlert, Plus, Radio, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { TaskState } from '@a2a-js/sdk'
import type { AgentDetail } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/copy-button'
import { InlineTextActions } from '@/components/a2a/parts'
import { MessageNotice } from '@/components/ai-elements/prompt-input'
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { HealthLabel } from '../service-status'
import type { Example } from './draft'
import { Composer } from './composer'
import { Welcome } from './examples'
import { ConversationAgent, ConversationTurns } from './conversation'
import { usePlayground } from './use-playground'
import { HistoryLayout, type EmbeddedChat, type Panel } from './history'

function ResponseSettings({
  stream,
  setStream,
  busy,
}: {
  stream: boolean
  setStream: (value: boolean) => void
  busy: boolean
}) {
  const t = useT()
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground"
          aria-label={t('响应设置')}
          title={t('响应设置')}
        >
          <SlidersHorizontal />
        </Button>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={6}
        collisionPadding={12}
        aria-label={t('响应设置')}
        className="z-50 w-64 space-y-1 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-md"
      >
        <label className="flex items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={stream}
            disabled={busy}
            onChange={(event) => setStream(event.target.checked)}
          />
          {t('流式响应')}
        </label>
        <p className="text-xs leading-5 text-muted-foreground">
          {t('开启后，发送消息时可以逐步接收服务返回的内容。')}
        </p>
      </Popover.Content>
    </Popover.Root>
  )
}

function TaskActions({
  session,
  canStream,
}: {
  session: ReturnType<typeof usePlayground>
  canStream: boolean
}) {
  const t = useT()
  const { turns, busy, waiting, needsInput, connection, canceling } = session
  const latest = turns.at(-1)
  const auth = latest?.reply.state === TaskState.TASK_STATE_AUTH_REQUIRED
  const unknown = connection === 'unknown'
  const messageId = !latest?.reply.taskId && latest?.message?.messageId
  if (!waiting && !needsInput && !unknown) return null
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {unknown && (
        <div
          role="alert"
          className="flex basis-full items-start gap-2 py-1 text-sm text-amber-800 dark:text-amber-300"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {latest?.reply.taskId ? (
            t('连接状态未知，请查询任务结果。')
          ) : messageId ? (
            <div>
              {t('执行结果未知，请用消息 ID 向服务负责人核对收件，避免重复提交。')}
              <div className="flex items-center gap-1 text-xs text-foreground">
                <code className="break-all select-all">{messageId}</code>
                <CopyButton label={t('消息 ID')} value={messageId} />
              </div>
            </div>
          ) : session.canReadBody ? (
            t('执行结果未知，请核对历史会话和调用记录后再新建对话。')
          ) : (
            t('执行结果未知，请联系服务负责人核对后再发送。')
          )}
        </div>
      )}
      {auth && (
        <p className="basis-full py-1 text-sm text-foreground">
          {t('请按服务说明完成认证，切勿在消息里填写密钥。')}
        </p>
      )}
      {(waiting || needsInput) && (
        <>
          {!busy && (
            <Button
              variant={unknown || auth ? 'default' : 'outline'}
              size="sm"
              disabled={canceling}
              onClick={session.query}
            >
              <RefreshCw />
              {t('查询任务结果')}
            </Button>
          )}
          {!busy && waiting && canStream && !auth && (
            <Button variant="outline" size="sm" disabled={canceling} onClick={session.subscribe}>
              <Radio />
              {t('恢复接收')}
            </Button>
          )}
          <Button
            variant="ghost"
            className="ms-auto"
            size="sm"
            disabled={canceling}
            onClick={session.cancel}
          >
            {canceling ? t('正在取消…') : t('取消任务')}
          </Button>
        </>
      )}
    </div>
  )
}

type Props = {
  path: string
  toolbar?: HTMLDivElement | null
  onExample?: (value: Example) => void
  embedded?: EmbeddedChat
} & Pick<AgentDetail, 'card' | 'forms' | 'health' | 'canReadBody'>

export default function Playground(props: Props) {
  const [stream, setStream] = useState(true)
  return (
    <ConversationAgent value={props.card}>
      <HistoryLayout path={props.path} embedded={props.embedded} canReadBody={props.canReadBody}>
        {(panel) => <Chat {...props} {...panel} stream={stream} setStream={setStream} />}
      </HistoryLayout>
    </ConversationAgent>
  )
}

function Chat({
  path,
  toolbar,
  onExample,
  embedded,
  card,
  forms,
  health,
  canReadBody,
  history,
  earlier,
  saved,
  menu,
  reset,
  stream,
  setStream,
}: Props & Panel & { stream: boolean; setStream: (value: boolean) => void }) {
  const t = useT()
  const [example, setExample] = useState<Example>()
  const canStream = !!card.capabilities.streaming
  const session = usePlayground(path, stream && canStream, history, saved, canReadBody)
  const { turns, busy, waiting, needsInput, canceling } = session
  const unknown = session.connection === 'unknown'
  if (session.syncFailed)
    return (
      <div className="m-auto flex items-center gap-2">
        {menu}
        <p role="alert">{t('无法同步会话，正在重试…')}</p>
        <Button onClick={reset} variant="outline" size="sm">
          {t('新对话')}
        </Button>
      </div>
    )
  const latest = turns.at(-1)?.reply
  const continuation = needsInput && !busy && !unknown
  const mode = unknown
    ? 'unknown'
    : busy || waiting || canceling
      ? 'waiting'
      : continuation
        ? 'continue'
        : 'ready'
  const options = canStream && (
    <ResponseSettings stream={stream} setStream={setStream} busy={busy} />
  )
  const actions = <TaskActions session={session} canStream={canStream} />
  const warning = health.status !== '正常' && health.status !== '未知' && (
    <HealthLabel health={health} />
  )
  function choose(skillId: string, text: string) {
    const selected = { skillId, text }
    setExample(selected)
    onExample?.(selected)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col text-sm [container-type:size]">
      {toolbar &&
        createPortal(
          <>
            {menu}
            {warning}
            <Button variant="ghost" size="sm" onClick={reset}>
              <Plus /> {t('新对话')}
            </Button>
            {options}
          </>,
          toolbar,
        )}
      <Conversation aria-label={t('对话记录')}>
        <ConversationContent className="mx-auto w-full max-w-3xl gap-0 py-0 sm:px-5 [&_.is-user]:max-w-[calc(100%-5rem)]">
          <InlineTextActions value>
            {earlier}
            {!turns.length && <Welcome card={card} forms={forms} choose={choose} />}
            <ConversationTurns
              turns={turns}
              connection={session.connection}
              taskActions={continuation ? actions : undefined}
            />
          </InlineTextActions>
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <div className="mx-auto max-h-[64cqh] w-full max-w-3xl shrink-0 space-y-1.5 overflow-y-auto overscroll-contain px-3 pt-2 pb-2 @md/chat:px-5 @md/chat:pb-3">
        {embedded && warning}
        {!continuation && actions}
        {!busy && latest?.messages.length && !latest.contextId ? (
          <p className="px-1 text-xs text-muted-foreground">
            {t('服务未返回上下文标识，后续消息可能无法关联此前对话。')}
          </p>
        ) : null}
        <Composer
          card={card}
          forms={forms}
          embedded={embedded}
          options={embedded && options}
          choose={choose}
          example={example}
          mode={mode}
          send={(parts, restoreDraft) => {
            session.send(parts, restoreDraft)
            setExample(undefined)
          }}
        />
        <MessageNotice canReadBody={canReadBody} />
      </div>
    </div>
  )
}
