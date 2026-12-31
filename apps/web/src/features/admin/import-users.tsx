import { translate, useT, type Message } from '@/i18n'
import { en } from '@/i18n/en'
import { useState } from 'react'
import { Download, Upload } from 'lucide-react'
import Papa from 'papaparse'
import { adminCreateUser, type AdminUser } from '@shunhua/contracts'
import { ActionDialog } from '@/components/action-dialog'
import { api, client } from '@/lib/api'

const columns: Message[] = ['姓名', '邮箱', '临时密码', '工号', '部门', '机构', '身份类型', '备注']
function download(name: string, rows: string[][]) {
  const csv = Papa.unparse(rows, { escapeFormulae: /^[\t\r\n]|^\s*[=+@-]/ })
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ExportUsers({ query }: { query: string }) {
  const t = useT()
  return (
    <ActionDialog
      trigger={
        <>
          <Download />
          {t('导出')}
        </>
      }
      variant="outline"
      title={t('导出用户')}
      detail={t(
        '导出本次筛选的所有用户，包含邮箱、组织信息、角色和登录时间。每次最多 10,000 人，请妥善保管文件。',
      )}
      confirm={t('下载 CSV')}
      run={async () => {
        const users = await api<AdminUser[]>('admin/users/export?' + query, 'POST', {})
        if (!users.length) throw new Error(t('当前筛选没有可导出的用户'))
        download(t('平台用户'), [
          [
            t('姓名'),
            t('邮箱'),
            t('工号'),
            t('部门'),
            t('机构'),
            t('身份类型'),
            t('平台角色'),
            t('状态'),
            t('注册时间'),
            t('最近登录'),
          ],
          ...users.map((u) => [
            u.name,
            u.email,
            u.studentNo ?? '',
            u.department ?? '',
            u.affiliation ?? '',
            u.identityType ?? '',
            u.role === 'ADMIN' ? t('管理员') : t('普通用户'),
            u.departedAt ? t('已离开') : u.disabled ? t('已停用') : t('账号正常'),
            u.createdAt,
            u.lastLoginAt ?? '',
          ]),
        ])
      }}
    />
  )
}

const englishHeaders = new Map(columns.map((key) => [en[key], key]))
type Row = Record<string, string>
async function readRows(file: File, invite: boolean) {
  if (file.size > 1024 * 1024) throw new Error(translate('文件不能超过 1 MB'))
  const result = Papa.parse<Row>(await file.text(), {
    header: true,
    skipEmptyLines: 'greedy',
    delimiter: ',',
    transformHeader: (key) => englishHeaders.get(key.trim()) ?? key.trim(),
  })
  if (result.errors.length || !result.data.length || result.data.length > 100)
    throw new Error(translate('请按模板填写 1 至 100 行数据，检查列数和分隔符'))
  const fields = result.meta.fields ?? []
  if (
    !(invite ? ['邮箱'] : columns.slice(0, 3)).every((k) => fields.includes(k)) ||
    fields.some((k) => !(invite ? ['邮箱'] : columns).some((column) => column === k))
  )
    throw new Error(translate('列标题与模板不符'))
  const emails = new Set<string>()
  return result.data.map((r, i) => {
    const email = r['邮箱'].trim().toLowerCase()
    if (emails.has(email)) throw new Error(translate('第 {{value}} 条邮箱重复', { value: i + 1 }))
    emails.add(email)
    const data = invite
      ? { email }
      : {
          name: r['姓名'],
          email,
          password: r['临时密码'],
          studentNo: r['工号'],
          department: r['部门'],
          affiliation: r['机构'],
          identityType: r['身份类型'],
          note: r['备注'],
        }
    const valid = invite
      ? adminCreateUser.shape.email.safeParse(email)
      : adminCreateUser.safeParse(data)
    if (!valid.success)
      throw new Error(
        translate('第 {{value}} 条资料有误，请检查邮箱、必填项和字段长度', { value: i + 1 }),
      )
    return data
  })
}

export function ImportUsers({ invite = false }: { invite?: boolean }) {
  const t = useT()
  const title = invite ? t('批量邀请') : t('导入用户')
  const [report, setReport] = useState('')
  const [done, setDone] = useState(false)
  const [count, setCount] = useState(0)
  return (
    <ActionDialog
      trigger={
        <>
          <Upload />
          {invite ? title : t('导入')}
        </>
      }
      title={title}
      variant="outline"
      detail={
        invite
          ? t('逐一向表格内的邮箱发送注册邀请。已有未使用邀请将更新。')
          : t(
              '将创建普通用户，首次登录必须改密。姓名、邮箱及 8 至 128 位临时密码必填。请单独安全交付密码并妥善清理文件。',
            )
      }
      confirm={
        done
          ? t('完成')
          : count
            ? t('确认{{value}} {{count}} 人', { value: invite ? t('邀请') : t('导入'), count })
            : t('确认{{verb}}', { verb: title })
      }
      canConfirm={done || count > 0}
      onOpen={() => {
        setCount(0)
        setDone(false)
        setReport('')
      }}
      run={async (_, form) => {
        if (done) return
        const rows = await readRows(form.get('file') as File, invite)
        const failed: string[] = []
        for (const [i, row] of rows.entries()) {
          setReport(
            t('正在处理 {{value}} / {{length}}，请勿关闭页面。', {
              value: i + 1,
              length: rows.length,
            }),
          )
          try {
            await api(invite ? 'admin/invitations' : 'admin/users', 'POST', row)
          } catch (err) {
            failed.push(
              t('第 {{value}} 条 · {{email}} · {{value2}}', {
                value: i + 1,
                email: row.email,
                value2: err instanceof Error ? err.message : t('处理失败'),
              }),
            )
          }
        }
        void client.invalidateQueries({
          queryKey: invite ? ['registration-invitations'] : ['users'],
        })
        setReport(
          [
            t('成功 {{value}} 条，失败 {{length}} 条。', {
              value: rows.length - failed.length,
              length: failed.length,
            }),
            ...failed,
          ].join('\n'),
        )
        setDone(true)
        // 保持弹窗展示逐条结果，由用户确认后关闭。
        return false
      }}
    >
      {!done && (
        <fieldset disabled={!!report && count > 0}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{t('UTF-8 CSV，每次最多 100 人')}</span>
            <button
              type="button"
              className="underline underline-offset-4"
              onClick={() =>
                download(t('{{title}}模板', { title }), [
                  invite ? [t('邮箱')] : columns.map((key) => t(key)),
                ])
              }
            >
              {t('下载模板')}
            </button>
          </div>
          <input
            aria-label={t('选择 CSV 文件')}
            type="file"
            name="file"
            accept=".csv"
            className="field"
            required
            onChange={async (e) => {
              setCount(0)
              setReport('')
              const field = e.currentTarget
              const file = field.files?.[0]
              if (!file) return
              try {
                const rows = await readRows(file, invite)
                if (field.files?.[0] === file) setCount(rows.length)
              } catch (error) {
                if (field.files?.[0] === file)
                  setReport(error instanceof Error ? error.message : t('无法读取文件'))
              }
            }}
          />
        </fieldset>
      )}
      {report && (
        <p role="status" className="mt-3 max-h-52 overflow-auto whitespace-pre-line break-all">
          {report}
        </p>
      )}
    </ActionDialog>
  )
}
