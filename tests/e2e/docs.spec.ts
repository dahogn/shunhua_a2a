import { glob, readFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { test, expect } from '@playwright/test'

test('两个静态站点公开改编来源和实际打包依赖的许可', async ({ request }) => {
  const notices = async (url: string) => {
    const response = await request.get(url)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toContain('text/plain')
    return (await response.text()).replaceAll('\r\n', '\n')
  }
  const web = await notices('/licenses.txt')
  for (const file of [
    'apps/web/LICENSE',
    'apps/web/src/components/ai-elements/LICENSE',
    'apps/licenses/Apache-2.0.txt',
    'apps/licenses/react-remove-scroll-bar.txt',
    'apps/web/node_modules/tailwindcss/LICENSE',
    'apps/web/node_modules/tw-animate-css/LICENSE',
  ]) {
    const original = await readFile(file, 'utf8')
    expect(web.includes(original.replaceAll('\r\n', '\n').trim()), file).toBe(true)
  }

  const docs = await notices('/docs/licenses.txt')
  expect(web.includes('Lucide Icons and Contributors')).toBe(true)
  expect(web.includes('Meta Platforms, Inc. and affiliates')).toBe(true)
  for (const file of [
    '@lucide/astro/LICENSE',
    'beautiful-mermaid/LICENSE',
    'copy-text-to-clipboard/license',
    'minisearch/LICENSE.txt',
  ]) {
    const original = await readFile('apps/docs/node_modules/' + file, 'utf8')
    expect(docs.includes(original.replaceAll('\r\n', '\n').trim()), file).toBe(true)
  }
  expect(await notices('/docs/en/licenses.txt')).toBe(docs)
})

test('公开索引只列出已发布文章，原文与仓库一致', async ({ request, baseURL }) => {
  const index = await request.get('/llms.txt')
  expect(index.headers()['content-type']).toContain('text/plain')
  const urls = [...(await index.text()).matchAll(/^- \[.+?\]\(([^)]+)\): .+/gm)].map(
    ([, url]) => new URL(url),
  )
  const paths = new Set(urls.map((url) => url.pathname))
  expect(paths.size).toBe(urls.length)
  expect(paths.has('/docs/raw/guides/connector.md')).toBe(true)
  expect(paths.has('/docs/raw/guides/starter.md')).toBe(true)
  expect(paths.has('/docs/raw/examples/team.md')).toBe(true)
  const expected = new Set<string>()
  for await (const file of glob('docs/**/*.md'))
    expected.add('/docs/raw/' + file.slice(5).replaceAll('\\', '/'))
  expect(paths).toEqual(expected)
  for (const url of urls) {
    expect(url.origin).toBe(new URL('/', baseURL).origin)
    expect(url.pathname).toMatch(/^\/docs\/raw\/[a-z0-9/-]+\.md$/)
    const file = url.pathname.slice('/docs/raw/'.length)
    const raw = await request.get(url.href)
    expect(raw.headers()['content-type']).toContain('text/markdown')
    expect(await raw.text()).toBe(await readFile('docs/' + file, 'utf8'))
    const html = await request.get(
      file === 'index.md' ? '/docs/' : '/docs/' + file.slice(0, -3) + '/',
    )
    expect(await html.text()).toContain(`href="${url.pathname}"`)
  }
  const original = await request.get('/docs/raw/deployment/install.md')
  const image = (await original.text()).match(/!\[.*?\]\((.+?\.png)\)/)?.[1]
  expect(image).toBe('../assets/starter.png')
  const screenshot = await request.get(posix.join('/docs/raw/deployment/', image!))
  expect(screenshot.headers()['content-type']).toContain('image/png')
  expect((await screenshot.body()).equals(await readFile('docs/assets/starter.png'))).toBe(true)
  for (const url of ['/docs/raw/PRD.md', '/docs/raw/AGENTS.md']) {
    expect((await request.get(url)).status()).toBe(404)
  }
})

test('双语开发指南按接入能力组织，导航与原文索引顺序一致', async ({ page }) => {
  const sections = [
    ['接入智能体', '已支持 A2A 协议', '尚未支持 A2A 协议', '开发示例', '进阶开发'],
    [
      'Connect an agent',
      'Already supports A2A',
      'Needs A2A support',
      'Code examples',
      'Advanced development',
    ],
  ]
  for (const [i, root] of ['/docs/', '/docs/en/'].entries()) {
    await page.goto(root + 'guides/existing-agents/')
    const groups = page
      .getByRole('navigation', { name: i ? 'Documentation' : '文档导航' })
      .locator('details details')
    await expect(groups.locator('summary')).toHaveText(sections[i])
    const links = groups.getByRole('link')
    await expect(links).toHaveCount(13)
    const actual = await links.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('href')),
    )
    const index = await (await page.request.get(i ? '/docs/en/llms.txt' : '/llms.txt')).text()
    const heading = i ? 'Developer guides' : '开发指南'
    const outline = index.split('## ' + heading + '\n')[1].split('\n## ')[0]
    expect([...outline.matchAll(/^### (.+)$/gm)].map((match) => match[1])).toEqual(sections[i])
    expect(
      [...outline.matchAll(/\/raw\/(.+?)\.md\)/g)].map((match) => root + match[1] + '/'),
    ).toEqual(actual)
  }
})

test('官网调用示例指向相应的 API 说明', async ({ page }) => {
  for (const [step, title] of [
    ['查询目录', '搜索服务'],
    ['读取卡片', '读取网关卡片'],
    ['发送消息', '普通消息'],
  ]) {
    await page.goto('/#start')
    const start = page.locator('#start')
    await start.getByRole('button', { name: step, exact: true }).click()
    await start.getByRole('link', { name: step + '指南' }).click()
    const heading = page.getByRole('heading', { name: title })
    await expect(heading).toBeVisible()
    if (step !== '查询目录') await expect(heading).toBeInViewport()
  }
})

test('图表和正文在浏览器禁用脚本时仍能直接阅读', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, baseURL })
  try {
    await page.goto('/docs/')
    const nav = page.getByRole('navigation', { name: '文档导航' })
    await nav.getByRole('link', { name: '系统架构' }).click()
    await expect(page.locator('article .diagram svg')).toContainText('网关 · 校验与转发')
    await nav.getByRole('link', { name: '网关与任务操作' }).click()
    await expect(page.locator('article .diagram svg')).toContainText('SendMessage')
    await expect(page.locator('article pre code').first()).toBeVisible()
  } finally {
    await page.close()
  }
})

test('内网 HTTP 缺少剪贴板接口时可以复制 AI 提示词', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/docs/')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await page.getByRole('button', { name: '复制给 AI' }).click()
  await expect(page.getByText('已复制到剪贴板')).toBeVisible()
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('/docs/raw/index.md')
})

test('访客可以搜索、阅读示例、复制代码和提供 AI 上下文', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  await page.goto('/docs/')
  await expect(page.getByRole('link', { name: '返回官网' })).toHaveAttribute('href', '/')
  await expect(page.getByRole('link', { name: '进入工作空间' })).toHaveAttribute(
    'href',
    '/workspace',
  )
  await expect(page.locator('article')).toContainText('A2A 智能体网关')
  await page.getByRole('link', { name: '私有部署', exact: true }).click()
  await expect(page.locator('h1')).toHaveText('单机私有部署')
  const starter = page.locator('article img[src*="starter"]')
  await starter.scrollIntoViewIfNeeded()
  await expect
    .poll(() => starter.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0)
  const sidebar = page.getByRole('navigation', { name: '文档导航' })
  await sidebar.getByRole('link', { name: '接入原理与架构图', exact: true }).click()
  await expect(page.locator('article')).toContainText('两个智能体直连')
  await expect(page.locator('article .diagram svg')).toBeVisible()
  await page.getByRole('link', { name: '同一个 Python 示例对照两种调用' }).click()
  await expect(page.getByRole('heading', { name: /对照直连和网关调用/ })).toBeInViewport()
  const topology = page.getByRole('img', { name: /资料助手通过网关查询题录/ })
  await topology.scrollIntoViewIfNeeded()
  await topology.evaluate((img: HTMLImageElement) => img.decode())
  await sidebar.getByRole('link', { name: 'Node.js 待办清单助手', exact: true }).click()
  await expect(page.getByRole('link', { name: '下载模板' })).toHaveAttribute(
    'href',
    '/starter/agent.mjs',
  )
  const indexes: string[] = []
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path.endsWith('/search.json')) indexes.push(path)
  })
  await page.goto('/docs/concepts/architecture/')
  await expect(page.locator('article .diagram svg')).toBeVisible()
  expect(indexes).toEqual([])
  await page.getByRole('button', { name: '搜索文档' }).click()
  const search = page.getByRole('searchbox')
  await search.fill('调用拓扑')
  await expect(page.getByRole('dialog')).toContainText('调用拓扑与调用记录')
  expect(indexes).toEqual(['/docs/search.json'])
  await search.press('Enter')
  await expect(page.locator('h1')).toHaveText('调用拓扑与调用记录')
  await sidebar.getByRole('link', { name: 'Python 题录查询助手', exact: true }).click()
  await page.getByRole('button', { name: '复制代码到剪贴板' }).first().click()
  await expect.poll(clipboard).toContain('mkdir paper-demo')
  await page.getByRole('button', { name: '复制原文' }).click()
  await expect.poll(clipboard).toContain('# Python 题录查询助手')
  await page.getByRole('button', { name: '复制给 AI' }).click()
  await expect.poll(clipboard).toContain('/docs/raw/examples/python.md')
  expect(await clipboard()).toContain('运行 Python 服务端和客户端')
  expect(await clipboard()).toContain('/llms.txt')
  await page.keyboard.press('Control+k')
  await search.fill('两个团队共享服务')
  await expect(page.getByRole('dialog')).toContainText('两个团队共享服务并核对委托')
  await search.press('Enter')
  await expect(page.locator('h1')).toHaveText('两个团队共享服务并核对委托')
  await page.getByRole('link', { name: '直接注册步骤' }).click()
  await expect(page.locator('h1')).toHaveText('Node.js 待办清单助手')
  await expect(page.getByRole('heading', { name: /注册到企业空间/ })).toBeInViewport()
})
