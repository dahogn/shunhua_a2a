import { useT } from '@/i18n'
import { useEffect, useState } from 'react'
import copyText from 'copy-text-to-clipboard'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function CopyButton({ value, label }: { value: string; label: string }) {
  const t = useT()
  const [notice, setNotice] = useState<'' | '已复制' | '请选中内容手动复制'>('')
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2500)
    return () => clearTimeout(timer)
  }, [notice])
  return (
    <span className="relative inline-flex">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8"
        aria-label={t('复制{{label}}', { label })}
        title={t('复制{{label}}', { label })}
        onClick={async (event) => {
          try {
            // 内网 HTTP 可能没有 Clipboard API。临时选区留在当前弹窗的焦点范围内。
            if (navigator.clipboard) await navigator.clipboard.writeText(value)
            else if (!copyText(value, { target: event.currentTarget.parentElement! }))
              throw new Error('Copy failed')
            setNotice('已复制')
          } catch {
            setNotice('请选中内容手动复制')
          }
        }}
      >
        {notice === '已复制' ? <Check className="text-emerald-600" /> : <Copy />}
      </Button>
      {notice && (
        <span
          role="status"
          className="absolute end-0 bottom-full z-10 rounded bg-foreground px-2 py-1 text-xs whitespace-nowrap text-background"
        >
          {t(notice)}
        </span>
      )}
    </span>
  )
}
