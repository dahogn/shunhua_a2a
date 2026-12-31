import { privateGatewayValue } from './private-values.js'
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { Card } from './card.js'

const uri = 'https://a2a-protocol.org/extensions/media-type-schemas/v1'
const draft = 'https://json-schema.org/draft/2020-12/schema'
const meta = new Ajv2020()
export type InputSchema = { type: 'object'; properties: Record<string, object> }
export type InputForm = {
  mediaType: string
  schema: InputSchema
  preferredFor?: string
  // 补充定义只属于指定技能。卡片声明按媒体类型匹配。
  skillId?: string
}

const common = ['type', 'title', 'description']
const objectKeys = new Set([...common, 'properties', 'required', 'additionalProperties'])
const arrayKeys = new Set([...common, 'items', 'minItems', 'maxItems'])
const scalarKeys = new Set([
  ...common,
  'minLength',
  'maxLength',
  'format',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'enum',
  'const',
  'default',
])
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

// 上游定义会进入浏览器的表单渲染器。限定可执行的校验关键字、嵌套及控件规模。
function renderable(node: unknown, depth = 0): boolean {
  if (!record(node) || depth > 5 || typeof node.type !== 'string') return false
  const keys = node.type === 'object' ? objectKeys : node.type === 'array' ? arrayKeys : scalarKeys
  if (Object.keys(node).some((k) => !keys.has(k))) return false
  if (node.type === 'object') {
    const fields = node.properties
    return (
      record(fields) &&
      Object.keys(fields).length > 0 &&
      (node.required === undefined ||
        (Array.isArray(node.required) &&
          node.required.every((key) => typeof key === 'string' && Object.hasOwn(fields, key)))) &&
      (node.additionalProperties === undefined || typeof node.additionalProperties === 'boolean') &&
      Object.entries(fields).every(
        ([key, value]) =>
          !!key &&
          !(key in Object.prototype) &&
          !/[.[\]]/.test(key) &&
          !key.startsWith('__') &&
          renderable(value, depth + 1),
      )
    )
  }
  if (node.type === 'array') return renderable(node.items, depth + 1)
  return (
    ['string', 'integer', 'number', 'boolean'].includes(node.type) &&
    (node.format === undefined ||
      (typeof node.format === 'string' &&
        ['email', 'date', 'date-time', 'time', 'uri', 'uuid'].includes(node.format))) &&
    [node.default, node.const, ...(Array.isArray(node.enum) ? node.enum : [])].every(
      (value) => value === undefined || ['string', 'number', 'boolean'].includes(typeof value),
    )
  )
}

export function inputSchema(value: unknown, dialect: unknown = draft): InputSchema | undefined {
  if (!record(value)) return
  const { $schema = dialect, ...schema } = value
  if ($schema !== draft && $schema !== 'http://json-schema.org/draft-07/schema#') return
  let json
  try {
    json = JSON.stringify(schema)
  } catch {
    return
  }
  if (/\\ud[89a-f][\da-f]{2}/i.test(json)) return
  if (json.length > 16384 || privateGatewayValue.test(json) || /Bearer\s+\S+|\\u0000/i.test(json))
    return
  if (schema.type === 'object' && renderable(schema) && meta.validateSchema(schema))
    return schema as InputSchema
}

export function declaredForms(card: Card): InputForm[] {
  const extension = card.capabilities.extensions?.find((entry) => entry.uri === uri)
  if (!extension || !('params' in extension)) return []
  const { params } = extension
  if (!record(params) || !Array.isArray(params.schemas)) return []
  const inputs = new Set(
    [...card.defaultInputModes, ...card.skills.flatMap((s) => s.inputModes ?? [])].map((mode) =>
      mode.split(';')[0].trim().toLowerCase(),
    ),
  )
  const forms = new Map<string, InputForm | undefined>()
  for (const entry of params.schemas) {
    if (!record(entry) || typeof entry.mediaType !== 'string') continue
    const mediaType = entry.mediaType.toLowerCase().trim()
    if (
      !inputs.has(mediaType) ||
      !/^(application\/json|text\/json|[\w.-]+\/[\w.+-]+\+json)$/.test(mediaType)
    )
      continue
    const schema =
      'url' in entry || forms.has(mediaType) ? undefined : inputSchema(entry.schema, entry.dialect)
    forms.set(mediaType, schema && { mediaType, schema })
  }
  if (Array.isArray(params.skills)) {
    for (const item of params.skills) {
      if (
        !record(item) ||
        typeof item.canonicalInputMode !== 'string' ||
        typeof item.skillId !== 'string'
      )
        continue
      const form = forms.get(item.canonicalInputMode.trim().toLowerCase())
      if (
        form &&
        card.skills.some(
          (s) =>
            s.id === item.skillId &&
            s.inputModes?.some((mode) => mode.trim().toLowerCase() === form.mediaType),
        )
      )
        form.preferredFor = item.skillId
    }
  }
  return [...forms.values()].filter((form) => !!form)
}
