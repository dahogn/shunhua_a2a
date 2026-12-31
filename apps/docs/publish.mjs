import assert from 'node:assert/strict'
import { appendFile, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { URL } from 'node:url'
import { load } from 'cheerio'
import { edition } from './sidebars.js'

// 从最终 HTML 提取分节正文，搜索结果与读者看到的标题、锚点保持一致。
function sections($, title, url) {
  const entries = [{ url, title, heading: '', text: '' }]
  $('article button, article svg, article style').remove()
  $('article .prose')
    .children()
    .each((_, node) => {
      const part = $(node)
      const text = part.text().replace(/\s+/g, ' ').trim()
      if (part.is('h2')) {
        entries.push({ title, url: url + '#' + part.attr('id'), heading: text, text: '' })
      } else if (text) entries.at(-1).text += text + ' '
    })
  return entries
}

async function publish({ english, root, index, source, name, pages }) {
  const output = 'dist' + root
  const images = new Set()
  const anchors = new Map()
  const links = []
  const search = []
  const sitemap = []
  const outline = [
    '# ' + name,
    '',
    english
      ? '> Shunhua is a self-hosted A2A gateway. Teams share and call agents in spaces and review communication according to their permissions. These links point to Markdown sources.'
      : '> 舜华（Shunhua）是可私有部署的 A2A 智能体网关。团队在空间内共享、调用服务，按权限核对通信记录。以下链接指向 Markdown 原文。',
  ]
  let previous = []
  for (const { id, url, parents, goal } of pages) {
    const $ = load(await readFile('dist' + url + 'index.html', 'utf8'))
    const canonical = new URL($('link[rel=canonical]').attr('href'))
    assert.equal(canonical.pathname, url)
    const title = $('h1').text()
    const file = id + '.md'
    const target = output + 'raw/' + file
    await mkdir(dirname(target), { recursive: true })
    await copyFile(join(source, file), target)
    $('article img').each((_, img) => {
      const src = $(img).attr('src')
      assert.ok(src.startsWith(root + 'raw/assets/'), src)
      const file = src.slice(root.length + 4)
      assert.match(file, /^assets\/[a-z0-9-]+\.png$/)
      images.add(file)
    })
    parents.forEach((label, level) => {
      if (previous[level] !== label) outline.push('', '#'.repeat(level + 2) + ' ' + label, '')
    })
    previous = parents
    outline.push(
      `- [${title}](${canonical.origin}${root}raw/${file}): ${goal}${english ? '.' : '。'}`,
    )
    sitemap.push(`<url><loc>${canonical.href}</loc></url>`)
    anchors.set(
      url,
      new Set(
        $('[id]')
          .toArray()
          .map((el) => el.attribs.id),
      ),
    )
    $('.prose a, .outline a').each((_, link) => {
      const to = new URL(link.attribs.href, canonical)
      // 默认部署地址也指向控制台和 API，只有文档页拥有这里收集的锚点。
      if (to.origin === canonical.origin && to.pathname.startsWith('/docs/')) links.push([url, to])
    })
    search.push(...sections($, title, url))
  }
  for (const [url, { pathname, hash }] of links) {
    const ids = anchors.get(pathname)
    assert.ok(
      ids && (!hash || ids.has(decodeURIComponent(hash.slice(1)))),
      url + ' → ' + pathname + hash,
    )
  }
  await mkdir(output + 'raw/assets', { recursive: true })
  for (const image of images) await copyFile(join(source, image), output + 'raw/' + image)
  await writeFile('dist' + index, outline.join('\n') + '\n')
  await writeFile(output + 'search.json', JSON.stringify(search))
  await writeFile(
    output + 'sitemap.xml',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + sitemap.join('') + '</urlset>',
  )
}

for (const english of [false, true]) await publish(edition(english))

// Vite 收集浏览器脚本的许可。另附静态图标、图表和页面生成工具的许可。
for (const name of ['@lucide/astro', 'beautiful-mermaid', 'astro', 'shiki']) {
  const license = await readFile('node_modules/' + name + '/LICENSE', 'utf8')
  await appendFile('dist/docs/licenses.txt', '\n## ' + name + '\n\n' + license.trim() + '\n')
}
await copyFile('dist/docs/licenses.txt', 'dist/docs/en/licenses.txt')
