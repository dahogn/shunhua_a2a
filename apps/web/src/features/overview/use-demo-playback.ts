import { useEffect, useRef, useState } from 'react'

export function useDemoPlayback(count: number) {
  const frame = useRef<HTMLElement>(null)
  const [index, setIndex] = useState(0)
  const [visible, setVisible] = useState(false)
  const [autoplay, setAutoplay] = useState(false)
  const [manual, setManual] = useState<boolean>()
  const playing = visible && (manual ?? autoplay)

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const updateMotion = () => setAutoplay(!motion.matches)
    let inView = false
    const updateVisibility = () => setVisible(inView && !document.hidden)
    const threshold = 0.25
    const observer = new IntersectionObserver(
      ([entry]) => {
        inView = entry.intersectionRatio >= threshold
        updateVisibility()
      },
      { threshold },
    )
    observer.observe(frame.current!)
    updateMotion()
    motion.addEventListener('change', updateMotion)
    document.addEventListener('visibilitychange', updateVisibility)
    return () => {
      observer.disconnect()
      motion.removeEventListener('change', updateMotion)
      document.removeEventListener('visibilitychange', updateVisibility)
    }
  }, [])

  useEffect(() => {
    if (!playing) return
    const timer = window.setTimeout(() => setIndex((index + 1) % count), 4400)
    return () => window.clearTimeout(timer)
  }, [count, index, playing])

  function seek(next: number) {
    setManual(false)
    setIndex(next)
  }

  function toggle() {
    if (!playing && index === count - 1) setIndex(0)
    setManual(!playing)
  }

  return { frame, index, playing, seek, toggle }
}
