import { translate } from '../i18n'
import { createContext } from 'react'

export const Retention = createContext<number | null>(null)

export function retentionLabel(seconds?: number | null) {
  if (seconds === 0) return translate('仅保留元数据')
  if (!seconds) return translate('正文长期保留')
  return (
    translate('正文保留 ') +
    (seconds % 86400 === 0 ? seconds / 86400 + translate(' 天') : seconds + translate(' 秒'))
  )
}
