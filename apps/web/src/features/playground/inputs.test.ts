import { Part } from '@a2a-js/sdk'
import { expect, test } from 'vitest'
import { changeLanguage, LocalizedError } from '../../i18n'
import { validateData } from '../../components/a2a/schema-form'
import { buildParts, checkFiles, compatible, resolveCapabilities } from './inputs'
import { applyExample, dataValue, emptyDraft, retainDraft } from './draft'

const card = {
  name: '试用',
  version: '1',
  description: '试用',
  skills: [],
  supportedInterfaces: [],
  capabilities: {},
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
}
const skill = { id: 's', name: '分析', description: '分析', tags: [] }

test('切换语言时已产生的附件与表单校验提示随之更新，文件名与字段名保持原样', async () => {
  const file = new File([''], '文档 {{name}}.pdf', { type: 'application/pdf' })
  const schema = {
    type: 'object' as const,
    properties: { count: { title: '数量', type: 'integer', minimum: 2 } },
  }
  const errors = [
    () => checkFiles([file], ['image/*', 'text/plain']),
    () => validateData(schema, { count: 1 }),
  ].map((validate) => {
    try {
      validate()
    } catch (error) {
      expect(error).toBeInstanceOf(LocalizedError)
      return error as Error
    }
    throw new Error('Expected a validation error')
  })
  expect(errors[0].message).toBe('文档 {{name}}.pdf 的格式不匹配，请选择 image/*、text/plain')
  expect(errors[1].message).toMatch(/^数量 .*2/)
  try {
    await changeLanguage('en')
    expect(errors[0].message).toBe(
      '文档 {{name}}.pdf has an unsupported format. Choose image/*, text/plain.',
    )
    expect(errors[1].message).toBe('数量 must be >= 2')
  } finally {
    await changeLanguage('zh-CN')
  }
})

test('并集只开放输入方式，不推断不同技能一定可以组合', () => {
  const image = new File([''], 'x.jpg', { type: 'image/jpeg' })
  const pdf = new File([''], 'a.pdf', { type: 'application/pdf' })
  const modes = resolveCapabilities({
    ...card,
    skills: [
      skill,
      { ...skill, id: 'vision', inputModes: ['text/plain', 'image/*'] },
      { ...skill, id: 'paper', inputModes: ['application/pdf', 'application/json'] },
    ],
  })
  expect(modes.text).toEqual(['text/plain'])
  expect(modes.files).toEqual(['image/*', 'application/pdf'])
  expect(compatible(modes, 'text/plain', undefined, [image])).toBe(true)
  expect(compatible(modes, undefined, modes.templates[0], [pdf])).toBe(true)
  expect(compatible(modes, 'text/plain', modes.templates[0], [pdf])).toBe(false)
  expect(compatible(modes, undefined, undefined, [pdf, image])).toBe(false)
})

test('同类型表单不串用，收回扩展能力清除关联草稿，保留可用文本', () => {
  const limited = { ...card, skills: [skill] }
  const full = {
    ...card,
    skills: [skill, { ...skill, id: 'deep', inputModes: ['application/json', 'application/pdf'] }],
  }
  const saved = [skill.id, 'deep'].map((skillId) => ({
    skillId,
    mediaType: 'application/json',
    schema: { type: 'object' as const, properties: {} },
  }))
  const modes = resolveCapabilities(full, saved)
  expect(modes.defaultTemplate).toBe('')
  expect(modes.templates.map((t) => t.id)).toEqual(['s:application/json', 'deep:application/json'])
  const example = { skillId: 'deep', text: '{"sample":"secret"}' }
  const draft = applyExample(
    {
      ...emptyDraft(modes),
      text: 'hello',
      files: [new File([''], 'a.pdf', { type: 'application/pdf' })],
    },
    modes,
    example,
  )
  expect(draft.active).toEqual('deep:application/json')
  expect(dataValue(draft, modes.templates[1])).toBe(example.text)
  expect(dataValue(draft, modes.templates[0])).toBe('')
  const next = retainDraft(draft, modes, resolveCapabilities(limited, saved))
  expect(next).toMatchObject({ text: 'hello', files: [], data: {}, active: undefined })
  expect(Object.keys(next.data)).toEqual([])
})

test('单独的 JSON 服务直接打开编辑器，卡片刷新保留未完成的草稿', () => {
  const modes = resolveCapabilities({
    ...card,
    defaultInputModes: ['Application/JSON; charset=UTF-8'],
  })
  const draft = { ...emptyDraft(modes), data: { 'application/json': { raw: '{' } } }
  expect(draft.active).toBe('application/json')
  expect(retainDraft(draft, modes, modes)).toEqual(draft)
})

test('未打开表单的 JSON 示例仍按声明校验，校验失败保留草稿', async () => {
  const mediaType = 'application/json'
  const schema = {
    type: 'object' as const,
    properties: { count: { type: 'integer', title: '数量', minimum: 1 } },
    required: ['count'],
  }
  const modes = resolveCapabilities({ ...card, skills: [{ ...skill, inputModes: [mediaType] }] }, [
    { mediaType, schema },
  ])
  const template = modes.templates[0]
  const example = { skillId: skill.id, text: '{"count":0}' }
  const draft = applyExample(emptyDraft(modes), modes, example)
  const build = (json: string) => buildParts({ ...draft, json, template, modes: modes.files })
  await expect(build(dataValue(draft, template))).rejects.toThrow('数量')
  expect(dataValue(draft, template)).toBe(example.text)
  await expect(build('{}')).rejects.toThrow('必填')
  const [part] = await build('{"count":3}')
  expect(Part.toJSON(part)).toEqual({ mediaType, data: { count: 3 } })
})

test('只对指定的文本技能补充 JSON，优先选用技能声明的媒体类型', () => {
  const schema = { type: 'object' as const, properties: { query: { type: 'string' } } }
  const local = { skillId: skill.id, mediaType: 'application/json', schema }
  const modes = resolveCapabilities({ ...card, skills: [skill] }, [local])
  expect(modes).toMatchObject({ text: ['text/plain'], templates: [{ form: local }] })
  expect(
    resolveCapabilities({ ...card, skills: [{ ...skill, id: 'other' }] }, [local]).templates,
  ).toEqual([])
  const preferred = { mediaType: 'application/vnd.query+json', preferredFor: skill.id, schema }
  const inputModes = [local.mediaType, preferred.mediaType]
  expect(
    resolveCapabilities({ ...card, skills: [{ ...skill, inputModes }] }, [
      local,
      preferred,
    ]).templates.map((t) => t.mediaType),
  ).toEqual([...inputModes].reverse())
})

test('采用技能覆盖或卡片默认格式，文件单独发送时保留名称和字节', async () => {
  expect(resolveCapabilities(card)).toMatchObject({
    text: ['text/plain'],
    templates: [],
    files: [],
  })
  const modes = resolveCapabilities({ ...card, skills: [{ ...skill, inputModes: ['image/*'] }] })
  expect(modes).toMatchObject({ text: [], templates: [], files: ['image/*'] })
  const file = new File([new Uint8Array([0, 255])], 'a.png', { type: 'image/png' })
  const [raw] = await buildParts({ text: '', files: [file], modes: modes.files })
  expect(Part.toJSON(raw)).toEqual({ raw: 'AP8=', filename: 'a.png', mediaType: 'image/png' })
  expect(() =>
    checkFiles(
      [new File([new Uint8Array(6 * 1024 * 1024 + 1)], 'b.png', { type: 'image/png' })],
      modes.files,
    ),
  ).toThrow('8 MiB')
})

test('JSON 不猜测业务字段，三种输入共存且嵌套 parts 保持原值', async () => {
  const modes = resolveCapabilities({
    ...card,
    skills: [
      {
        ...skill,
        inputModes: ['text/plain', 'application/vnd.test+json', 'text/csv'],
      },
    ],
  })
  const data = [{ parts: [{ raw: 'a' }] }, false, 0, null]
  const file = new File(['a,b'], 'x.csv', { type: 'text/csv' })
  expect(compatible(modes, modes.text[0], modes.templates[0], [file])).toBe(true)
  const parts = await buildParts({
    text: '分析',
    textType: modes.text[0],
    json: JSON.stringify(data),
    template: modes.templates[0],
    files: [file],
    modes: modes.files,
  })
  expect(parts.map((p) => Part.toJSON(p))).toEqual([
    { text: '分析', mediaType: 'text/plain' },
    { data, mediaType: 'application/vnd.test+json' },
    { filename: 'x.csv', mediaType: 'text/csv', raw: 'YSxi' },
  ])
})
