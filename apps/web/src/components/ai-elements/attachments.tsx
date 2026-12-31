import { useT } from '@/i18n'
// Adapted from Vercel AI Elements, Copyright 2023 Vercel, Inc. (Apache-2.0).
// https://github.com/vercel/ai-elements/blob/main/packages/elements/src/attachments.tsx
// Inline variant for browser files with opt-in, disposable local previews.
import { useEffect, useState } from 'react'
import { FileIcon, X } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function InlineAttachment({
  file,
  preview,
  disabled,
  onRemove,
}: {
  file: File
  preview: boolean
  disabled: boolean
  onRemove: () => void
}) {
  const t = useT()
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!preview || !/^(image|video)\//.test(file.type)) {
      setUrl('')
      return
    }
    const local = URL.createObjectURL(file)
    setUrl(local)
    return () => URL.revokeObjectURL(local)
  }, [file, preview])

  return (
    <div className="flex max-w-full items-center gap-2 rounded-md bg-muted py-1 ps-1.5 pe-1 text-xs">
      <div className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded bg-background">
        {!url ? (
          <FileIcon className="size-4 text-muted-foreground" />
        ) : file.type.startsWith('image/') ? (
          <img alt={file.name} src={url} className="size-full object-cover" />
        ) : (
          <video className="size-full object-cover" preload="metadata" muted src={url} />
        )}
      </div>
      <span className="min-w-0 truncate" title={file.name}>
        {file.name}
      </span>
      <span className="shrink-0 text-muted-foreground">{Math.ceil(file.size / 1024)} KiB</span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label={t('移除 ') + file.name}
        disabled={disabled}
        onClick={onRemove}
      >
        <X />
      </Button>
    </div>
  )
}
