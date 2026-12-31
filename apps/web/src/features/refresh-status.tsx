import { createContext, useContext, type ReactNode } from 'react'
import { useT } from '@/i18n'

const Delayed = createContext(false)
export const useRefreshDelayed = () => useContext(Delayed)

export function RefreshStatus({
  delayed,
  dialog,
  children,
}: {
  delayed: boolean
  dialog?: boolean
  children: ReactNode
}) {
  const t = useT()
  const parent = useRefreshDelayed()
  // 原生对话框限制焦点和读屏范围，重连提示必须跟随当前对话框。
  return (
    <Delayed value={parent || delayed}>
      {((!parent && delayed) || (parent && dialog)) && (
        <p role="status" className="sh-refresh shrink-0 px-4 py-1 text-center text-sm">
          {t('刷新失败，正在重连…')}
        </p>
      )}
      {children}
    </Delayed>
  )
}
