import { afterEach, expect, test } from 'vitest'
import { changeLanguage } from '../../i18n'
import { auditDetail, auditLabel } from './audit'

afterEach(() => changeLanguage('zh-CN'))

test('日志只翻译平台的字段与状态，保留用户输入和原始记录', async () => {
  const edit = {
    action: '编辑资料',
    detail: JSON.stringify([
      ['姓名', '正常', '待接管'],
      ['备注', null, '空 → 备注：{{name}}'],
    ]),
  }
  const old = { action: '编辑资料', detail: '备注：原文 → 待接管' }
  await changeLanguage('en')
  expect(auditLabel(edit.action)).toBe('Edited profile')
  expect(auditDetail(edit)).toBe('Name: 正常 → 待接管\nNotes: Empty → 空 → 备注：{{name}}')
  expect(auditDetail(old)).toBe(old.detail)
  expect(auditDetail({ action: '停用账号', detail: '正常 → 停用至 2027-01-01' })).toBe(
    'Active → Disabled until 2027-01-01',
  )
  expect(auditDetail({ action: '导出用户', detail: '共 1 人' })).toBe('1 user')
  expect(auditDetail({ action: '导出用户', detail: '共 20 人' })).toBe('20 users')
  expect(auditDetail({ action: '其他', detail: '共 1 人' })).toBe('共 1 人')
  await changeLanguage('zh-CN')
  expect(auditLabel(edit.action)).toBe('编辑资料')
  expect(auditDetail(edit)).toBe('姓名：正常 → 待接管\n备注：空 → 空 → 备注：{{name}}')
})
