import { useT } from '@/i18n'
import { lazy, Suspense, useMemo, useState } from 'react'
import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'

import { JsonLoading } from './loading'

const Surface = lazy(() => import('./surface'))

export function JsonViewer({ value }: { value: unknown }) {
  const t = useT()
  const [tree, setTree] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const text = useMemo(() => JSON.stringify(value, null, 2) ?? '', [value])
  const large = text.length > 65536
  return (
    <div className="min-w-0 rounded-md border bg-background p-2 text-left text-xs font-normal text-foreground">
      <div className="mb-1 flex items-center gap-1">
        <span className="me-auto px-1 font-mono text-muted-foreground">JSON</span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => setTree(!tree)}
        >
          {tree ? t('原文') : t('树形')}
        </Button>
        <CopyButton value={text} label="JSON" />
      </div>
      {tree ? (
        <Suspense fallback={<JsonLoading label={t('JSON 树')} />}>
          <Surface readOnly label={t('JSON 树')} text={text} tree />
        </Suspense>
      ) : (
        <>
          <pre className="max-h-80 overflow-auto overscroll-contain px-1 pb-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
            {large && !expanded ? text.slice(0, 1024) + '…' : text}
          </pre>
          {large && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? t('收起') : t('展开全部内容')}
            </Button>
          )}
        </>
      )}
    </div>
  )
}
