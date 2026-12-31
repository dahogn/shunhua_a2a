import { useT } from '@/i18n'
import { Lines } from '@/components/loading'

export const surfaceHeight = (label: string) =>
  label === 'JSON' ? 'h-[clamp(5rem,14dvh,12rem)]' : 'h-[clamp(8rem,24dvh,18rem)]'

export function JsonLoading({ label }: { label: string }) {
  const t = useT()
  return (
    <Lines
      label={t('正在加载{{tab}}…', { tab: label })}
      rows={6}
      className={surfaceHeight(label) + ' overflow-hidden rounded-md border p-3'}
    />
  )
}
