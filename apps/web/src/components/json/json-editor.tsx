import { useT } from '@/i18n'
import { lazy, Suspense, useState } from 'react'
import { Button } from '@/components/ui/button'

import { JsonLoading } from './loading'

const Surface = lazy(() => import('./surface'))

type Props = {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  label?: string
}

export function JsonEditor({ value, onChange, disabled = false, label = 'JSON' }: Props) {
  const t = useT()
  const [tree, setTree] = useState(false)
  const valid = canParse(value)
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex items-center gap-2 text-xs">
        <span className="me-auto font-medium">{label}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 text-xs"
          disabled={disabled || !valid}
          onClick={() => onChange(JSON.stringify(JSON.parse(value), null, 2))}
        >
          {t('格式化')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          disabled={disabled || !valid}
          onClick={() => setTree(!tree)}
        >
          {tree && valid ? t('文本') : t('树形')}
        </Button>
      </div>
      <Suspense fallback={<JsonLoading label={label} />}>
        <Surface
          text={value}
          readOnly={disabled}
          tree={tree && valid}
          label={label}
          change={onChange}
        />
      </Suspense>
    </div>
  )
}

function canParse(value: string) {
  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}
