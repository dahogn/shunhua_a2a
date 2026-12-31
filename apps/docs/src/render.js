import { readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { renderMermaidSVG } from 'beautiful-mermaid'
import GithubSlugger from 'github-slugger'
import { imageSize } from 'image-size'
import { marked, Renderer } from 'marked'
import { createHighlighter } from 'shiki'

const themes = { light: 'github-light', dark: 'github-dark' }
const highlighter = createHighlighter({
  themes: Object.values(themes),
  langs: ['shellscript', 'http', 'json', 'markdown', 'powershell', 'python', 'typescript', 'yaml'],
})

function diagram(text) {
  const svg = renderMermaidSVG(text, {
    bg: 'var(--diagram-bg, Canvas)',
    fg: 'var(--diagram-ink, currentColor)',
    accent: 'var(--diagram-accent, #2563eb)',
    transparent: true,
    padding: 18,
    layerSpacing: 26,
  })
    // 去掉库注入的 Google Fonts 与全局字体规则，图表继承页面字体。
    .replace(/<style>[\s\S]*?svg \{/, '<style>.diagram > svg {')
  if (svg.includes('@import')) throw new Error('图表包含外部样式')
  return `<div class="diagram">${svg}</div>\n`
}

export async function render({ text, id, root, source, english }) {
  const shiki = await highlighter
  const slugger = new GithubSlugger()
  const headings = []
  let hasImage = false
  const directory = posix.dirname(id)
  let title

  class Article extends Renderer {
    heading({ text, depth, tokens }) {
      const anchor = slugger.slug(text)
      const label = this.parser.parseInline(tokens, this.parser.textRenderer)
      if (depth === 1) {
        title = label
        return ''
      }
      if (depth <= 3) headings.push({ id: anchor, text: label, level: depth })
      return `<h${depth} id="${anchor}">${this.parser.parseInline(tokens)}</h${depth}>\n`
    }

    link(token) {
      const [path, fragment] = token.href.split('#')
      if (!path.endsWith('.md') || /^https?:/.test(path)) return super.link(token)
      const target = posix.join(directory, path).slice(0, -3)
      const route = target === 'index' ? root : root + target + '/'
      return super.link({ ...token, href: fragment ? route + '#' + fragment : route })
    }

    image(token) {
      const file = posix.join(directory, token.href)
      if (!/^assets\/[a-z0-9-]+\.png$/.test(file)) throw new Error('请核对插图 ' + file)
      const { width, height } = imageSize(readFileSync(join(source, file)))
      const firstScreen =
        !hasImage && ['platform/discover', 'platform/observe'].includes(id)
      const loading = firstScreen ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'
      hasImage = true
      return super
        .image({ ...token, href: root + 'raw/' + file })
        .replace('<img ', `<img width="${width}" height="${height}" ${loading} `)
    }

    table(token) {
      return `<div class="table-wrap">${super.table(token)}</div>\n`
    }

    code({ text, lang = 'text' }) {
      if (lang === 'mermaid') return diagram(text)
      const label = english ? 'Copy code to clipboard' : '复制代码到剪贴板'
      const code = shiki.codeToHtml(text, { lang, themes })
      return `<div class="code-block"><button type="button" class="copy-code" aria-label="${label}">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="7" y="7" width="11" height="11" rx="2"/><path d="M13 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h1"/>
        </svg>
      </button>${code}</div>\n`
    }
  }

  const html = marked.parse(text, { renderer: new Article() })
  if (!title) throw new Error('缺少文档标题 ' + id)
  return { title, html, headings }
}
