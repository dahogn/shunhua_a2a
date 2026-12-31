import { useT } from '@/i18n'
import { memo, useMemo, useState } from 'react'
import { CircleCheck, CircleDashed, CirclePause, CircleX, FileText } from 'lucide-react'
import {
  Role,
  TaskState,
  type Artifact as ArtifactData,
  type Message as MessageData,
} from '@a2a-js/sdk'
import { diagnostics } from '@shunhua/contracts'
import { Artifact, ArtifactContent, ArtifactHeader } from '@/components/ai-elements/artifact'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { JsonViewer } from '@/components/json/json-viewer'
import { DetailsSummary } from '@/components/ui/details-summary'
import { inProgress, taskLabel } from '@/lib/a2a/protocol'
import { cn } from '@/lib/utils'
import { artifactParts } from './content'
import { PartsRenderer } from './parts'

export const ProtocolFrame = memo(function ProtocolFrame({ data }: { data: unknown }) {
  if (typeof data === 'string') {
    try {
      return <JsonViewer value={JSON.parse(data)} />
    } catch {
      return <pre className="whitespace-pre-wrap [overflow-wrap:anywhere]">{data}</pre>
    }
  }
  return <JsonViewer value={data} />
})

export const A2AMessage = memo(function A2AMessage({ message }: { message: MessageData }) {
  const user = message.role === Role.ROLE_USER
  return (
    <Message from={user ? 'user' : 'assistant'}>
      <MessageContent>
        <PartsRenderer parts={message.parts} agent={!user} />
      </MessageContent>
    </Message>
  )
})

export function TaskStatus({
  state,
  variant = 'record',
}: {
  state: TaskState
  variant?: 'record' | 'reply' | 'last'
}) {
  const t = useT()
  const failed = state === TaskState.TASK_STATE_FAILED || state === TaskState.TASK_STATE_REJECTED
  const completed = state === TaskState.TASK_STATE_COMPLETED
  const paused =
    state === TaskState.TASK_STATE_INPUT_REQUIRED || state === TaskState.TASK_STATE_AUTH_REQUIRED
  const stopped = failed || state === TaskState.TASK_STATE_CANCELED
  const Icon = stopped ? CircleX : completed ? CircleCheck : paused ? CirclePause : CircleDashed
  const current = variant === 'reply'
  const working = current && inProgress(state)
  return (
    <p
      className={cn(
        'flex items-center gap-1.5 text-xs font-medium text-muted-foreground',
        variant !== 'last' && failed && 'text-destructive',
        current && completed && 'text-emerald-700 dark:text-emerald-400',
        current && paused && 'text-amber-800 dark:text-amber-300',
        working && 'text-link',
      )}
    >
      <Icon className={cn('size-3.5 shrink-0', working && 'motion-safe:animate-spin')} />
      {variant === 'last' && <span>{t('上次状态')}</span>}
      {!failed && t('任务 · ')}
      {taskLabel(state) ?? state}
      {failed && variant === 'record' && ' · ' + t(diagnostics.TASK)}
    </p>
  )
}

const progressLabels = {
  receiving: '接收中',
  partial: '内容可能不完整',
  complete: '接收完成',
} as const

export function ArtifactMetadata({ artifact, label }: { artifact: ArtifactData; label?: string }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  if (!artifact.metadata && !artifact.extensions.length) return null
  return (
    <details className="space-y-2 text-xs" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <DetailsSummary className="w-fit text-muted-foreground hover:text-foreground">
        {t('查看元数据')}
        {label && ' · ' + label}
      </DetailsSummary>
      {expanded && (
        <JsonViewer value={{ metadata: artifact.metadata, extensions: artifact.extensions }} />
      )}
    </details>
  )
}

export const A2AArtifact = memo(function A2AArtifact({
  artifact,
  progress,
  chunk,
}: {
  artifact: ArtifactData
  progress?: keyof typeof progressLabels
  chunk?: { append: boolean; last: boolean }
}) {
  const t = useT()
  const name = artifact.name || t('任务产物')
  const record = progress === undefined
  const parts = useMemo(
    () => (record ? artifact.parts : artifactParts(artifact.parts)),
    [record, artifact.parts],
  )
  const part = parts.length === 1 ? parts[0] : undefined
  const singleFile =
    progress === 'complete' && (part?.content?.$case === 'text' || part?.content?.$case === 'data')
  return (
    <Artifact>
      <ArtifactHeader>
        <FileText className="size-4 shrink-0 text-teal-700 dark:text-teal-300" />
        <h4 className="min-w-0 flex-1 font-medium">{name}</h4>
        {!singleFile && (
          <span
            className={
              progress === 'partial'
                ? 'text-xs font-medium text-amber-800 dark:text-amber-300'
                : 'text-xs text-muted-foreground'
            }
          >
            {progress && t(progressLabels[progress])}
            {chunk && (chunk.append ? t('追加') : t('产物更新'))}
            {chunk?.last && t(' · 最后一段')}
          </span>
        )}
      </ArtifactHeader>
      <ArtifactContent>
        {artifact.description && (
          <p className="text-xs text-muted-foreground">{artifact.description}</p>
        )}
        <PartsRenderer
          parts={parts}
          agent
          artifact={name}
          streaming={progress === 'receiving'}
          download={record ? 'all' : singleFile ? 'compact' : 'files'}
        />
        {record && <ArtifactMetadata artifact={artifact} />}
      </ArtifactContent>
    </Artifact>
  )
})
