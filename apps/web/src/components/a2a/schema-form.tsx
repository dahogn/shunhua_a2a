import { LocalizedError, translate, locale, useT, type Message } from '../../i18n'
import Form from '@rjsf/core'
import { englishStringTranslator, TranslatableString } from '@rjsf/utils'
import { customizeValidator } from '@rjsf/validator-ajv8'
import type { ErrorObject } from 'ajv'
import { Ajv2020 } from 'ajv/dist/2020'
import zh from 'ajv-i18n/localize/zh'
import type { InputSchema } from '@shunhua/contracts'

const labels: Partial<Record<TranslatableString, Message>> = {
  [TranslatableString.AddButton]: '添加一项',
  [TranslatableString.RemoveButton]: '移除',
  [TranslatableString.MoveUpButton]: '上移',
  [TranslatableString.MoveDownButton]: '下移',
  [TranslatableString.YesLabel]: '是',
  [TranslatableString.NoLabel]: '否',
}
const validator = customizeValidator({
  AjvClass: Ajv2020,
  ajvOptionsOverrides: { ownProperties: true, strictNumbers: true },
})

export function validateData(schema: InputSchema, data: unknown) {
  const { errors, validationError } = validator.rawValidation<ErrorObject>(schema, data)
  if (validationError) throw new LocalizedError('无法校验表单，请联系智能体负责人。')
  const error = errors?.[0]
  if (!error) return
  const path = error.instancePath.split('/').slice(1)
  if (error.keyword === 'required') path.push(String(error.params.missingProperty))
  const field = schema.properties[path[0]]
  if (field && 'title' in field && typeof field.title === 'string') path[0] = field.title
  const chinese = { ...error }
  zh([chinese])
  throw new LocalizedError(() => {
    const message =
      error.keyword === 'required'
        ? translate('为必填项')
        : locale() === 'zh-CN'
          ? chinese.message
          : error.message
    return (path.join('.') || 'JSON') + ' ' + message
  })
}

export function SchemaForm({
  schema,
  data,
  disabled,
  change,
}: {
  schema: InputSchema
  data: Record<string, unknown>
  disabled: boolean
  change: (data: Record<string, unknown>) => void
}) {
  const t = useT()
  return (
    <Form<Record<string, unknown>>
      tagName="div"
      className="input-schema space-y-2 p-2 text-sm [overflow-wrap:anywhere]"
      schema={schema}
      validator={validator}
      translateString={(key, params) =>
        labels[key] ? t(labels[key]) : englishStringTranslator(key, params)
      }
      experimental_defaultFormStateBehavior={{ arrayMinItems: { populate: 'never' } }}
      disabled={disabled}
      formData={data}
      onChange={({ formData }) => change(formData ?? {})}
      noHtml5Validate
      showErrorList={false}
      uiSchema={{ 'ui:submitButtonOptions': { norender: true } }}
    />
  )
}
