import { auditActions, profileEdits, type AdminLog } from '@shunhua/contracts'
import { locale, translate } from '../../i18n'

export function auditLabel(action: string) {
  return locale() === 'en' && Object.hasOwn(auditActions, action)
    ? auditActions[action as keyof typeof auditActions]
    : action
}

// 只格式化平台生成的状态与计数。资料值、管理员填写的原因和其他审计原文不作文本替换。
export function auditDetail({ action, detail }: Pick<AdminLog, 'action' | 'detail'>) {
  if (!detail) return detail
  if (action === '编辑资料') {
    try {
      const edits = profileEdits.parse(JSON.parse(detail))
      return edits
        .map(([key, previous, next]) =>
          translate('{{field}}：{{before}} → {{after}}', {
            field: translate(key),
            before: previous || translate('空'),
            after: next || translate('空'),
          }),
        )
        .join('\n')
    } catch {
      return detail
    }
  }
  if (locale() !== 'en') return detail
  if (action === '导出用户') {
    const count = /^共 (\d+) 人$/.exec(detail)
    if (count) return translate('共 {{count}} 人', { count: Number(count[1]) })
  }
  if (action === '停用账号' || action === '恢复账号') {
    return detail
      .split(' → ')
      .map((value) => {
        if (value === '正常') return translate('账号正常')
        if (value === '停用') return translate('已停用')
        if (value.startsWith('停用至 '))
          return translate('停用至 {{time}}', { time: value.slice(4) })
        return value
      })
      .join(' → ')
  }
  if (action === '强制退出登录' || action === '撤销个人密钥') {
    const changed = /^(单个|全部)（(\d+)）$/.exec(detail)
    if (changed)
      return translate(changed[1] === '单个' ? '单个（{{count}}）' : '全部（{{count}}）', {
        count: Number(changed[2]),
      })
    if (detail.startsWith('空间 ')) return translate('空间 {{id}}', { id: detail.slice(3) })
  }
  return detail
}
