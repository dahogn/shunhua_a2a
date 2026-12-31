import { useT } from '@/i18n'
import { useId, useMemo, useState } from 'react'
import type { AgentDetail } from '@shunhua/contracts'
import { SelectField, SelectItem } from '@/components/ui/select'
import { textExamples, type Example } from './playground/draft'
import { Snippet } from './access-fields'
import { curlSend, nodeSend } from './gateway-commands'

// 重新从当前卡片解析示例。聊天草稿、附件和历史消息不会进入可复制代码。
export function SendExamples({ data, initial }: { data: AgentDetail; initial?: Example }) {
  const t = useT()
  const id = useId()
  const [selected, choose] = useState(initial)
  const [sender, setSender] = useState('Node.js 24')
  const options = useMemo(() => textExamples(data.card, data.forms), [data.card, data.forms])
  if (!options.length) return null
  const index = selected
    ? options.findIndex((o) => o.skillId === selected.skillId && o.part.text === selected.text)
    : 0
  const part = options[index]?.part
  const url = data.card.supportedInterfaces[0].url
  function chooseAt(i: number) {
    const option = options[i]
    choose({ skillId: option.skillId, text: option.part.text })
  }
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('发送文本消息')}</h3>
        <SelectField
          compact
          aria-label={t('发送示例语言')}
          value={sender}
          onValueChange={setSender}
        >
          <SelectItem value="Node.js 24">Node.js 24</SelectItem>
          <SelectItem value="cURL">cURL</SelectItem>
        </SelectField>
      </div>
      {options.length > 5 ? (
        <div className="space-y-1">
          <label htmlFor={id} className="text-xs font-medium">
            {t('技能示例')}
          </label>
          <SelectField
            id={id}
            value={part ? String(index) : ''}
            placeholder={t('选择一个文本示例')}
            onValueChange={(value) => chooseAt(Number(value))}
          >
            {options.map((o, i) => (
              <SelectItem key={i} value={String(i)}>
                {o.label}
              </SelectItem>
            ))}
          </SelectField>
        </div>
      ) : (
        (options.length > 1 || !part) && (
          <fieldset className="min-w-0">
            <legend className="text-xs font-medium">{t('技能示例')}</legend>
            <div className="flex flex-wrap gap-x-4">
              {options.map((o, i) => (
                <div key={i} className="flex min-w-0 items-center gap-1.5">
                  <input
                    id={id + i}
                    type="radio"
                    name={id}
                    checked={i === index}
                    onChange={() => chooseAt(i)}
                    className="size-4 shrink-0 accent-primary"
                  />
                  <label className="cursor-pointer py-2" htmlFor={id + i}>
                    {o.label}
                  </label>
                </div>
              ))}
            </div>
          </fieldset>
        )
      )}
      {part ? (
        <>
          <blockquote className="border-s-2 ps-3 whitespace-pre-wrap" dir="auto">
            {part.text}
          </blockquote>
          <p className="text-xs leading-5 text-muted-foreground">
            {t(
              '代码使用上面的文本示例。在 {{shell}} 中运行前请核对内容和目标。每次执行都会发起新调用，可能产生费用，获授权成员可查看消息和结果。',
              { shell: sender === 'cURL' ? 'Bash' : t('PowerShell 或 Bash') },
            )}
          </p>
          <Snippet
            key={sender + index}
            label={t('发送消息 · ') + sender}
            code={sender === 'cURL' ? curlSend(part, url) : nodeSend(part, url)}
          />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('当前选择没有匹配的文本示例，请重新选择。')}
        </p>
      )}
    </section>
  )
}
