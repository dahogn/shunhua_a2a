import { useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { createJSONEditor, Mode, type Content } from 'vanilla-jsoneditor'
import 'vanilla-jsoneditor/themes/jse-theme-dark.css'
import { useTheme } from '@/context/theme-provider'
import { cn } from '@/lib/utils'
import { surfaceHeight } from './loading'

type Props = {
  text: string
  tree: boolean
  label: string
  readOnly: boolean
  change?: (text: string) => void
}

export default function Surface({ text, tree, label, readOnly, change }: Props) {
  const { resolvedTheme } = useTheme()
  const host = useRef<HTMLDivElement>(null)
  const instance = useRef<ReturnType<typeof createJSONEditor> | null>(null)
  const latest = useRef({ text, change })
  useLayoutEffect(() => {
    latest.current.change = change
    if (latest.current.text !== text) {
      latest.current.text = text
      instance.current?.update({ text })
    }
  }, [text, change])
  useLayoutEffect(() => {
    let mounted = true
    const editor = createJSONEditor({
      target: host.current!,
      props: {
        ariaLabel: label,
        readOnly,
        mode: tree ? Mode.tree : Mode.text,
        content: { text: latest.current.text },
        mainMenuBar: false,
        navigationBar: false,
        statusBar: false,
        askToFormat: false,
        onRenderContextMenu: () => false,
        onChange(content: Content) {
          if (readOnly || !mounted) return
          const next = 'text' in content ? content.text : JSON.stringify(content.json, null, 2)
          latest.current.text = next
          latest.current.change?.(next)
        },
      },
    })
    instance.current = editor
    // 文本模式的 onChange 有防抖。切换模板和表单提交前先让编辑器提交最后一次修改。
    const form = host.current?.closest('form')
    function flush() {
      if (!readOnly && !tree)
        flushSync(() => {
          editor.validate()
        })
    }
    form?.addEventListener('submit', flush, true)
    const element = host.current!
    element.addEventListener('focusout', flush, true)
    return () => {
      mounted = false
      form?.removeEventListener('submit', flush, true)
      element.removeEventListener('focusout', flush, true)
      instance.current = null
      void editor.destroy()
    }
  }, [tree, readOnly, label])

  return (
    <div
      ref={host}
      className={cn(
        'min-w-0 overflow-hidden rounded-md text-left text-sm font-normal whitespace-normal text-foreground [--jse-main-border:1px_solid_var(--border)]',
        'sh-enter',
        surfaceHeight(label),
        resolvedTheme === 'dark' && 'jse-theme-dark',
      )}
      onKeyDown={(e) => {
        if (
          !readOnly &&
          (e.ctrlKey || e.metaKey) &&
          e.key === 'Enter' &&
          !e.nativeEvent.isComposing
        ) {
          e.preventDefault()
          e.currentTarget.closest('form')?.requestSubmit()
        }
      }}
    />
  )
}
