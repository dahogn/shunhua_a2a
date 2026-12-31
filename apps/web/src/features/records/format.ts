import { dateFormat, translate } from '../../i18n'
import { taskStateFromJSON } from '@a2a-js/sdk'
import { invocationStatuses, type Invocation } from '@shunhua/contracts'
import { taskLabel } from '@/lib/a2a/protocol'

export const time = dateFormat({
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
  hour12: false,
})

export function outcome({ status, taskState }: Pick<Invocation, 'status' | 'taskState'>) {
  const state = status === 'OK' && taskState ? taskLabel(taskStateFromJSON(taskState)) : undefined
  return state ?? translate(invocationStatuses[status])
}
