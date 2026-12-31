import { expect, test } from 'vitest'
import type { Failure } from '@shunhua/contracts'
import { diagnosis } from './diagnosis'

const sent = {
  method: 'SendMessage',
  status: 'ERROR' as const,
  taskState: null,
  forwardedAt: '2026-12-26T10:00:00Z',
}

test('拒绝、连接前失败和已投递的失败有不同的处置建议', () => {
  const cases: [Failure, boolean, string, boolean][] = [
    ['FORBIDDEN', false, '网关拒绝', false],
    ['CIRCUIT_OPEN', false, '网关拒绝', false],
    ['REQUEST', false, '网关拒绝', false],
    ['REQUEST', true, '上游拒绝', false],
    ['TOKEN', false, '获取上游令牌失败', false],
    ['AUTH', true, '上游认证失败', false],
    ['UPSTREAM_DENIED', true, '上游拒绝授权', false],
    ['DNS', false, '上游不可达', false],
    ['CONNECTION', false, '上游不可达', false],
    ['CONNECTION', true, '上游连接中断', true],
    ['PROTOCOL', true, '协议错误', true],
    ['INTERRUPTED', false, '网关失联', true],
    ['FIRST_FRAME_TIMEOUT', true, '首响应超时', true],
  ]
  for (const [failure, forwarded, label, unknown] of cases) {
    const hint = diagnosis({ ...sent, failure, forwardedAt: forwarded ? sent.forwardedAt : null })
    expect(hint).toMatchObject({ label: label + (unknown ? ' · 结果未知' : ''), unknown })
    expect(hint?.detail.includes('避免重复提交')).toBe(unknown)
  }
})

test('任务状态与传输结果独立，读取失败不能算作重复发送风险', () => {
  const lost = { ...sent, failure: 'DISCONNECTED' as const, status: 'DISCONNECTED' as const }
  for (const method of ['SendMessage', 'SendStreamingMessage', 'CancelTask']) {
    expect(diagnosis({ ...lost, method })?.unknown).toBe(true)
    expect(diagnosis({ ...lost, method, taskState: 'TASK_STATE_COMPLETED' })?.unknown).toBe(false)
  }
  for (const method of ['GetTask', 'ListTasks', 'SubscribeToTask'])
    expect(diagnosis({ ...lost, method })?.unknown).toBe(false)
  const failed = { ...sent, status: 'FAILED' as const, failure: 'TASK' as const }
  expect(diagnosis({ ...failed, taskState: 'TASK_STATE_FAILED' })).toMatchObject({
    label: '任务失败',
    unknown: false,
  })
  expect(diagnosis({ ...failed, taskState: 'TASK_STATE_REJECTED' })?.label).toBe('任务被拒绝')
  const ok = { ...sent, status: 'OK' as const, failure: null }
  expect(diagnosis(ok)).toBeNull()
  expect(diagnosis({ ...ok, taskState: 'TASK_STATE_COMPLETED' })).toBeNull()
  expect(diagnosis({ ...ok, taskState: 'TASK_STATE_WORKING' })?.detail).toContain('GetTask')
  expect(diagnosis({ ...ok, taskState: 'TASK_STATE_INPUT_REQUIRED' })?.detail).toContain('补充输入')
  expect(diagnosis({ ...lost, status: 'RUNNING' })).toBeNull()
})
