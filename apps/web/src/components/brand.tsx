import { useT } from '@/i18n'
import { Link } from '@tanstack/react-router'

export function BrandMark() {
  return <img className="sh-mark" src="/docs/mark.svg" width={32} height={32} alt="" />
}

export function Brand({ compact = false }: { compact?: boolean }) {
  const t = useT()
  return (
    <Link
      to="/"
      aria-label={t('返回 Shunhua 官网')}
      title={t('返回官网')}
      className="flex w-fit items-center gap-2 rounded-lg text-[21px] font-[650] tracking-[-0.05em] transition-opacity hover:opacity-80"
    >
      <BrandMark />
      <span className={compact ? 'md:hidden' : undefined}>Shunhua</span>
    </Link>
  )
}

export function BrushStroke() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 210 18"
      fill="currentColor"
      className="absolute -bottom-[0.035em] left-[2%] size-auto w-[102%]"
    >
      <path d="M3 12C40 2 127-4 202 6Q213 8 204 11C133 8 61 12 11 17Q-2 18 3 12Z" />
    </svg>
  )
}
