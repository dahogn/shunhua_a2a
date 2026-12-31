import { translate } from '../../i18n'
import { diagnostics, terminalTaskStates, type Failure, type Invocation } from '@shunhua/contracts'

type Evidence = Pick<Invocation, 'failure' | 'status' | 'forwardedAt' | 'taskState' | 'method'>

function cause(failure: Failure, r: Evidence) {
  switch (failure) {
    case 'POLICY':
    case 'FORBIDDEN':
    case 'RATE_LIMIT':
    case 'CONCURRENCY_LIMIT':
    case 'CIRCUIT_OPEN':
    case 'CHAIN_CYCLE':
    case 'CHAIN_DEPTH':
    case 'CHAIN_BUDGET':
    case 'TARGET_UNAVAILABLE':
    case 'CARD':
    case 'CHANGED':
      return translate('网关拒绝')
    case 'REQUEST':
      return r.forwardedAt ? translate('上游拒绝') : translate('网关拒绝')
    case 'TLS':
    case 'DNS':
    case 'CONNECT_TIMEOUT':
      return translate('上游不可达')
    case 'CONNECTION':
      return r.forwardedAt ? translate('上游连接中断') : translate('上游不可达')
    case 'PROTOCOL':
      return translate('协议错误')
    case 'TASK':
      return r.taskState === 'TASK_STATE_REJECTED' ? translate('任务被拒绝') : translate('任务失败')
    case 'AUTH':
      return translate('上游认证失败')
    case 'TOKEN':
      return translate('获取上游令牌失败')
    case 'UPSTREAM_DENIED':
      return translate('上游拒绝授权')
    case 'UPSTREAM':
    case 'HTTP':
      return translate('上游响应错误')
    case 'INTERRUPTED':
      return translate('网关失联')
    case 'DISCONNECTED':
      return translate('客户端断开')
    case 'FIRST_FRAME_TIMEOUT':
      return translate('首响应超时')
    case 'IDLE_TIMEOUT':
      return translate('等待事件超时')
    case 'TIMEOUT':
      return translate('请求超时')
  }
}

// 连接就绪只说明开始投递。没有终态时，断开或错误响应不能证明服务未执行。
// 崩溃可能先于首帧入库，此时即使没有转发时间，也不能判定请求未发出。
export function diagnosis(r: Evidence) {
  if (r.status === 'RUNNING') return null
  const { failure, taskState } = r
  if (!failure) {
    if (!taskState || terminalTaskStates.has(taskState)) return null
    const detail =
      taskState === 'TASK_STATE_INPUT_REQUIRED'
        ? translate('请由原调用方在原任务上补充输入。')
        : taskState === 'TASK_STATE_AUTH_REQUIRED'
          ? translate('请由原调用方按服务要求完成授权，核对原任务。')
          : translate('本次响应未包含终态，请由原调用方通过 GetTask 核对原任务。')
    return { label: translate('任务未结束'), detail, unknown: false }
  }
  const writes =
    r.method === 'SendMessage' || r.method === 'SendStreamingMessage' || r.method === 'CancelTask'
  const unknown =
    writes &&
    !(taskState && terminalTaskStates.has(taskState)) &&
    (failure === 'INTERRUPTED' ||
      (!!r.forwardedAt &&
        !['REQUEST', 'AUTH', 'TOKEN', 'UPSTREAM_DENIED', 'TASK'].includes(failure)))
  const label = cause(failure, r) + (unknown ? translate(' · 结果未知') : '')
  const detail =
    translate(diagnostics[failure]) +
    (unknown
      ? translate(
          '请由原调用方通过 GetTask 核对原任务。没有任务编号时联系服务负责人核对收件，避免重复提交。',
        )
      : '')
  return { label, detail, unknown }
}
