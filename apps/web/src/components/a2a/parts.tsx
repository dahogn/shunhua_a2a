import { useT } from '@/i18n'
import {
  createContext,
  lazy,
  memo,
  Suspense,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { CatchBoundary } from '@tanstack/react-router'
import { Download, ExternalLink, Eye, FileCode2, FileText } from 'lucide-react'
import type { Part } from '@a2a-js/sdk'
import { CopyButton } from '@/components/copy-button'
import { JsonViewer } from '@/components/json/json-viewer'
import { externalUrl, previewType, readablePart } from './content'

const Markdown = lazy(() => import('./markdown'))
export const InlineTextActions = createContext(false)

function RemoteFile({ value, name }: { value: string; name: string }) {
  const t = useT()
  const url = externalUrl(value)
  if (!url)
    return (
      <span>
        {t('无法打开文件链接 · ')}
        {name || t('地址无效')}
      </span>
    )
  return (
    <a
      className="inline-flex items-center gap-1.5 underline underline-offset-4"
      href={url.href}
      target="_blank"
      rel="noopener noreferrer"
    >
      <ExternalLink className="size-4 shrink-0" />
      {name || url.href} · {url.host}
    </a>
  )
}

function Attachment({ part, name, compact }: { part: Part; name: string; compact?: boolean }) {
  const t = useT()
  const [src, setSrc] = useState('')
  const type = previewType(part)
  const { content } = part
  useEffect(() => {
    if (!content) return
    const value =
      content.$case === 'raw'
        ? new Uint8Array(content.value)
        : content.$case === 'data'
          ? JSON.stringify(content.value, null, 2)
          : content.value
    const url = URL.createObjectURL(new Blob([value], { type }))
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [content, type])
  if (!src) return null
  if (compact)
    return (
      <a
        className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs hover:bg-accent"
        href={src}
        download={name}
        aria-label={t('下载 ') + name}
        title={name}
      >
        <Download className="size-3.5" />
        {t('下载')}
      </a>
    )
  return (
    <div className="my-1 space-y-1.5">
      {type.startsWith('image/') && (
        <img
          loading="lazy"
          src={src}
          alt={name}
          className="max-h-60 max-w-full rounded-md object-contain"
        />
      )}
      {type.startsWith('audio/') && (
        <audio controls preload="metadata" src={src} aria-label={name} className="max-w-full" />
      )}
      {type.startsWith('video/') && (
        <video
          controls
          preload="metadata"
          src={src}
          aria-label={name}
          className="max-h-60 max-w-full rounded-md"
        />
      )}
      <a
        className="flex w-fit max-w-full items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-xs hover:bg-accent"
        href={src}
        download={name}
        aria-label={t('下载 ') + name}
      >
        <FileText className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate" title={name}>
          {name}
        </span>
        {content?.$case === 'raw' && (
          <span className="shrink-0 text-muted-foreground">
            {Math.ceil(content.value.length / 1024)} KiB
          </span>
        )}
        <Download className="size-3.5 shrink-0" />
      </a>
    </div>
  )
}

function TextPart({
  value,
  markdown,
  streaming,
  download,
}: {
  value: string
  markdown: boolean
  streaming: boolean
  download?: ReactNode
}) {
  const t = useT()
  const [source, setSource] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const inline = useContext(InlineTextActions) && !download
  const long = value.length > 65536
  const plain = (
    <div className="whitespace-pre-wrap">
      {long && !expanded ? value.slice(0, 2048) + '…' : value}
    </div>
  )
  const view =
    markdown && !source && (!long || expanded) ? (
      <CatchBoundary getResetKey={() => 0} errorComponent={() => plain}>
        <Suspense fallback={plain}>
          <Markdown text={value} streaming={streaming} />
        </Suspense>
      </CatchBoundary>
    ) : (
      plain
    )
  if (streaming) return view
  const label = source ? t('查看排版') : t('查看原文')
  return (
    <div
      className={
        inline ? 'group/part relative flex min-w-0 items-start gap-2 leading-relaxed' : 'space-y-2'
      }
    >
      <div className="min-w-0">
        {view}
        {long && (
          <button
            type="button"
            className="mt-1 text-xs text-link hover:underline"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t('收起正文') : t('展开完整正文')}
          </button>
        )}
      </div>
      <div
        className={
          inline
            ? '-my-1 flex shrink-0 items-center text-muted-foreground opacity-0 transition-opacity group-hover/part:opacity-100 focus-within:opacity-100 group-[.is-user]:absolute group-[.is-user]:end-full group-[.is-user]:pe-5'
            : 'flex items-center gap-2 text-xs text-muted-foreground'
        }
      >
        <CopyButton label={t('正文')} value={value} />
        {markdown && (!long || expanded) && (
          <button
            type="button"
            className={
              inline
                ? 'grid size-8 place-items-center rounded-full hover:bg-accent hover:text-foreground'
                : 'hover:text-foreground'
            }
            aria-label={label}
            title={label}
            onClick={() => setSource(!source)}
          >
            {inline ? source ? <Eye size={16} /> : <FileCode2 size={16} /> : label}
          </button>
        )}
        {download}
      </div>
    </div>
  )
}

function attachmentName(part: Part, name: string) {
  const kind = part.content?.$case
  return part.filename || name + (kind === 'data' ? '.json' : kind === 'text' ? '.txt' : '')
}

const PartRenderer = memo(function PartRenderer({
  part,
  name,
  agent,
  streaming,
  compact,
}: {
  part: Part
  name?: string
  agent: boolean
  streaming: boolean
  compact: boolean
}) {
  const t = useT()
  const { content, filename } = part
  if (!content) return <span>{t('无法识别内容，请查看协议报文。')}</span>
  if (content.$case === 'url') return <RemoteFile value={content.value} name={filename} />
  if (streaming && content.$case === 'raw')
    return (
      <span>
        {t('正在接收 ')}
        {filename || name || t('附件')}…
      </span>
    )
  const readable = readablePart(part, agent)
  const attachment = !streaming && (filename || content.$case === 'raw' || name) && (
    <Attachment part={part} name={attachmentName(part, name || t('附件'))} compact={compact} />
  )
  const footer = compact && readable && readable.kind !== 'json'
  return (
    <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
      {readable?.kind === 'json' ? (
        <JsonViewer value={readable.value} />
      ) : (
        readable && (
          <TextPart
            value={readable.value}
            markdown={readable.kind === 'markdown'}
            streaming={streaming}
            download={footer && attachment}
          />
        )
      )}
      {!footer && attachment}
    </div>
  )
})

export function PartsRenderer({
  parts,
  agent,
  artifact,
  streaming = false,
  download = 'all',
}: {
  parts: Part[]
  agent: boolean
  artifact?: string
  streaming?: boolean
  download?: 'all' | 'files' | 'compact'
}) {
  return parts.map((part, i) => {
    // 混合产物中的说明文字没有文件名，不能用产物标题为它逐段生成附件。
    const name = download === 'files' && part.content?.$case === 'text' ? undefined : artifact
    return (
      <PartRenderer
        key={i}
        part={part}
        agent={agent}
        name={name && name + (parts.length > 1 ? '-' + (i + 1) : '')}
        streaming={streaming && i === parts.length - 1}
        compact={download === 'compact'}
      />
    )
  })
}
