import assert from 'node:assert/strict'
import { existsSync, globSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import process from 'node:process'
import { URL } from 'node:url'
import GithubSlugger from 'github-slugger'
import { marked } from 'marked'

// 核对仓库入口、相对路径和原文下载。
const read = (path) => readFileSync(path, 'utf8')
const files = (patterns) => globSync(patterns).map((path) => path.replaceAll('\\', '/'))
const dist = 'apps/docs/dist/'
const editions = [
  { source: 'docs/', raw: 'docs/raw/', index: 'llms.txt' },
  {
    source: 'apps/docs/i18n/en/docs/',
    raw: 'docs/en/raw/',
    index: 'docs/en/llms.txt',
  },
]
const articles = files('docs/**/*.md')
  .map((name) => name.slice('docs/'.length))
  .sort()
for (const { source, raw, index } of editions) {
  assert.ok(existsSync(dist + raw), '请先运行 pnpm --filter @shunhua/docs build')
  const published = []
  marked.walkTokens(marked.lexer(read(dist + index)), (token) => {
    if (token.type !== 'link') return
    const { pathname } = new URL(token.href)
    assert.ok(pathname.startsWith('/' + raw), pathname)
    const name = pathname.slice(raw.length + 1)
    assert.match(name, /^[a-z0-9/-]+\.md$/)
    published.push(name)
  })
  assert.deepEqual(published.sort(), articles, '请核对 ' + index + ' 和公开文档的发布范围')
  assert.deepEqual(
    files(source + '**/*.md').sort(),
    articles.map((name) => source + name),
    '请补齐文档 ' + source,
  )
  for (const name of articles)
    assert.ok(read(source + name) === read(dist + raw + name), '请重新构建文档 ' + source + name)
}

const anchors = new Map()
const references = []
for (const file of files([
  '*.md',
  'lab/*.md',
  ...editions.map(({ source }) => source + '**/*.md'),
])) {
  const slugger = new GithubSlugger()
  const ids = new Set()
  anchors.set(file, ids)
  marked.walkTokens(marked.lexer(read(file)), (token) => {
    if (token.type === 'heading') ids.add(slugger.slug(token.text))
    if (token.type === 'link' || token.type === 'image') references.push([file, token.href])
    if (token.type === 'html') {
      for (const [, url] of token.text.matchAll(/\s(?:href|src)=["']([^"']+)["']/gi))
        references.push([file, url])
    }
    if (token.type === 'code' && token.lang === 'json')
      assert.doesNotThrow(() => JSON.parse(token.text), file + ' 中的 JSON 示例格式有误')
  })
}

const images = new Set()
for (const [file, href] of references) {
  if (URL.canParse(href) && ['http:', 'https:'].includes(new URL(href).protocol)) continue
  const [path, fragment] = href.split('#').map(decodeURIComponent)
  const target = path ? posix.join(posix.dirname(file), path) : file
  if (
    editions.some(({ source }) => file.startsWith(source) && target.startsWith(source + 'assets/'))
  )
    images.add(target)
  if (
    !href ||
    href.startsWith('/') ||
    target === '..' ||
    target.startsWith('../') ||
    !existsSync(target) ||
    (fragment && !anchors.get(target)?.has(fragment))
  ) {
    process.stderr.write(file + ' → ' + href + '\n')
    process.exitCode = 1
  }
}
assert.deepEqual(
  new Set(files(editions.map(({ source }) => source + 'assets/**/*'))),
  images,
  '请核对公开文档引用的图片',
)
for (const file of images) {
  const { source, raw } = editions.find(({ source }) => file.startsWith(source))
  assert.ok(
    readFileSync(file).equals(readFileSync(dist + raw + file.slice(source.length))),
    '请重新构建插图 ' + file,
  )
}

if (!process.exitCode)
  process.stdout.write(
    `已核对 ${anchors.size} 篇 Markdown，${articles.length * editions.length} 篇公开原文，${images.size} 张插图。\n`,
  )
