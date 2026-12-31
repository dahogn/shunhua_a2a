import { useEffect, useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

function LoadingStatus({ label }: { label: string }) {
  const status = useRef<HTMLSpanElement>(null)
  const last = useRef('')
  useEffect(() => {
    const element = status.current!
    // 短请求跳过播报。连续加载同一区域时也让读屏器识别变化。
    const timer = setTimeout(() => {
      last.current = label === last.current ? label + '\u00a0' : label
      element.textContent = last.current
    }, 150)
    return () => {
      clearTimeout(timer)
      element.textContent = ''
    }
  }, [label])
  return <span ref={status} className="sr-only" role="status" />
}

export function Skeleton({ className }: { className?: string }) {
  return <span className={cn('sh-skeleton block h-3 rounded-md', className)} />
}

export function Loading({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <>
      <LoadingStatus label={label} />
      <div aria-busy="true" aria-hidden="true" inert className={className}>
        {children}
      </div>
    </>
  )
}
