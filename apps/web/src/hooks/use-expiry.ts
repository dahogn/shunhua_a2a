import { useCallback, useSyncExternalStore } from 'react'

// 期限到达时立即隐藏已打开的历史；休眠中的标签页恢复时重新核对。
export function useExpiry(expiresAt?: string | null) {
  const deadline = expiresAt ? Date.parse(expiresAt) : Infinity
  const subscribe = useCallback(
    (update: () => void) => {
      if (!Number.isFinite(deadline)) return () => {}
      let timer: number
      const check = () => {
        window.clearTimeout(timer)
        const remaining = deadline - Date.now()
        if (remaining > 0) timer = window.setTimeout(check, Math.min(remaining, 2_147_000_000))
        else update()
      }
      check()
      document.addEventListener('visibilitychange', check)
      return () => {
        window.clearTimeout(timer)
        document.removeEventListener('visibilitychange', check)
      }
    },
    [deadline],
  )
  return useSyncExternalStore(subscribe, () => Date.now() >= deadline)
}
