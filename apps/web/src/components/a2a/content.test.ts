import { Part } from '@a2a-js/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { artifactParts, externalUrl, previewType, readablePart } from './content'
import Markdown from './markdown'

test('报告正文原样拼接，独立文件、格式变化和结构化内容保留边界', () => {
  const parts = [
    { text: '## 审稿意' },
    { text: '见\n\n**样' },
    { text: '本**' },
    { text: '甲', filename: '甲.txt' },
    { text: '乙', filename: '乙.txt' },
    { text: '说明' },
    { text: '原', mediaType: 'text/plain' },
    { text: '文', mediaType: 'text/plain; charset=utf-8' },
    { data: { rows: 2 } },
    { text: '1', mediaType: 'application/json' },
    { text: '2', mediaType: 'application/json' },
  ].map((part) => Part.fromJSON(part))
  const result = artifactParts(parts)
  expect(result.map((part) => part.content?.value)).toEqual([
    '## 审稿意见\n\n**样本**',
    '甲',
    '乙',
    '说明',
    '原文',
    { rows: 2 },
    '1',
    '2',
  ])
  expect(result[1]).toBe(parts[3])
  expect(result[2]).toBe(parts[4])
  expect(parts[0].content?.value).toBe('## 审稿意')
})

test('以实际 Part 决定排版，保留纯文本、无效 JSON 与 JSON 标量', () => {
  const read = (part: object, agent = true) => readablePart(Part.fromJSON(part), agent)
  expect(read({ text: '# 原文', mediaType: 'text/plain' })?.kind).toBe('text')
  expect(read({ text: '# 标题' })?.kind).toBe('markdown')
  expect(read({ text: '# 输入' }, false)?.kind).toBe('text')
  expect(read({ text: 'false', mediaType: 'application/vnd.api+json; charset=utf-8' })).toEqual({
    kind: 'json',
    value: false,
  })
  expect(read({ data: 0, mediaType: 'text/plain' })).toEqual({ kind: 'json', value: 0 })
  expect(read({ text: '{', mediaType: 'application/json' })).toEqual({ kind: 'text', value: '{' })
})

test('仅预览白名单媒体与可解码文本，地址拒绝凭证和脚本', () => {
  const raw = (mediaType: string) => Part.fromJSON({ raw: 'YWJj', mediaType })
  expect(readablePart(raw('text/plain'), true)?.value).toBe('abc')
  expect(readablePart(raw('text/html'), true)).toBeUndefined()
  expect(previewType(raw('image/svg+xml'))).toBe('application/octet-stream')
  expect(previewType(raw('image/png'))).toBe('image/png')
  expect(previewType(Part.fromJSON({ text: '<svg/>', mediaType: 'image/png' }))).toBe(
    'application/octet-stream',
  )
  expect(externalUrl('https://name:password@example.com')).toBeUndefined()
  expect(externalUrl('javascript:alert(1)')).toBeUndefined()
})

test.each([false, true])('Markdown 仅允许主动打开外部链接，流式模式 %s', (streaming) => {
  const text = [
    '# 标题',
    '[参考](https://example.com/paper)',
    '[脚本](javascript:alert(1))',
    '![图](https://example.com/image)',
    '<img src="https://example.com/image" />',
    '<iframe src="https://example.com"></iframe>',
  ].join('\n\n')
  const html = renderToStaticMarkup(createElement(Markdown, { text, streaming }))
  expect(html).toContain('<h1')
  expect(html).toContain('href="https://example.com/paper"')
  expect(html).not.toMatch(/<(img|iframe|script|link)|src="|href="javascript:/)
})
