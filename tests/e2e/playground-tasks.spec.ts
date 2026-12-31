import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import { expect, test, type Page, type Response } from '@playwright/test'
import { register } from './signup.js'
import { gatewaySpace } from './gateway-fixture.js'

const origin = 'http://127.0.0.1:5196'
const card = {
  name: '长任务服务',
  description: '验证任务操作',
  version: '1',
  supportedInterfaces: [
    { protocolVersion: '1.0', protocolBinding: 'JSONRPC', url: origin + '/rpc' },
  ],
  capabilities: { streaming: true },
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  skills: [{ id: 'run', name: '执行', tags: [], description: '执行长任务' }],
}
const headers = { 'X-Shunhua': 'web' }
test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')

test('投递前断开保留草稿和待补充的任务，收件后断开禁止重复发送', async ({ page }) => {
  test.setTimeout(45000)
  const { base, post, dispose } = await gatewaySpace(page.request, '故障恢复')
  const ids = { taskId: randomUUID(), contextId: randomUUID() }
  const received: { method: string; params: { message: { messageId: string } } }[] = []
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') return res.end(JSON.stringify(card))
    const call = (await json(req)) as (typeof received)[number] & { id: string }
    received.push(call)
    if (received.length > 2) return res.destroy()
    const first = received.length === 1
    const state = first ? 'TASK_STATE_INPUT_REQUIRED' : 'TASK_STATE_COMPLETED'
    const text = first ? '要统计哪些反馈？' : '本周有 4 条售后问题需要跟进。'
    const message = { role: 'ROLE_AGENT', messageId: randomUUID(), ...ids, parts: [{ text }] }
    const task = { id: ids.taskId, contextId: ids.contextId, status: { state, message } }
    const data = JSON.stringify({ jsonrpc: '2.0', id: call.id, result: { task } })
    res.setHeader('Content-Type', 'text/event-stream')
    res.end('data: ' + data + '\n\n')
  })
  const start = () => once(server.listen(Number(new URL(origin).port), '127.0.0.1'), 'listening')
  const stop = async () => {
    if (!server.listening) return
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  }
  try {
    await start()
    const { id } = await post(base + '/registry', { cardUrl: origin + '/card' })
    const history = base + '/agents/' + id + '/playground/conversations'
    const latest = async () => (await (await page.request.get(history)).json()).items[0]
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/workspace')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('在线体验').click()
    const dialog = page.getByRole('dialog', { name: /在线体验/ })
    const box = dialog.getByRole('textbox', { name: '消息', exact: true })
    const shot = (name: string) =>
      dialog.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' })
    await stop()
    const text = '请汇总本周的客户反馈'
    await box.fill(text)
    await button('发送').click()
    await expect(dialog).toContainText('连接失败')
    await expect.poll(async () => (await latest()).execution).not.toBe('running')
    await shot('offline')
    expect((await latest()).execution).toBe('idle')
    await expect(box).toHaveValue(text)
    await expect(dialog).toContainText('未投递')
    await expect(dialog).not.toContainText('结果未知')
    await start()
    expect(received).toHaveLength(0)
    await button('发送').click()
    await expect(button('继续任务')).toBeVisible()
    await expect(box).toHaveValue('')

    await stop()
    await box.fill('只统计售后问题')
    await button('继续任务').click()
    await expect(box).toBeEditable()
    await expect(box).toHaveValue('只统计售后问题')
    await expect(dialog.getByRole('article').last()).toContainText('未投递')
    await expect(dialog).not.toContainText('已回复')
    expect(await latest()).toMatchObject({
      execution: 'idle',
      taskState: 'TASK_STATE_INPUT_REQUIRED',
    })
    await shot('follow-up')
    await start()
    await button('继续任务').click()
    await expect(dialog).toContainText('任务 · 已完成')
    await expect(dialog.getByText('已回复')).toHaveCount(1)
    await expect(dialog).toContainText('本周有 4 条售后问题需要跟进。')
    expect(received[1].params.message).toMatchObject(ids)
    await box.fill('检查剩余问题')
    await button('发送').click()
    await expect(dialog).toContainText('执行结果未知')
    await expect(box).not.toBeEditable()
    await expect(box).toHaveValue('')
    const messageId = received[2].params.message.messageId
    await expect(dialog.getByText(messageId, { exact: true })).toBeVisible()
    const alerts = dialog.getByRole('article').getByRole('alert')
    await expect(alerts.last()).toBeInViewport({ ratio: 1 })
    await shot('unknown')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await button('复制消息 ID').click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(messageId)
    await dialog.getByRole('log').hover()
    await page.mouse.wheel(0, -900)
    await expect(alerts.first()).toBeInViewport()
    await page.setViewportSize({ width: 1440, height: 800 })
    await expect(button('回到底部')).toBeVisible()
    await expect(alerts.first()).toBeInViewport()
    await button('回到底部').click()
    await expect(alerts.last()).toBeInViewport({ ratio: 1 })
    await button('关闭').click()
    await button('在线体验').click()
    await expect(dialog).toContainText('执行结果未知')
    await expect(dialog.getByText(messageId, { exact: true })).toBeVisible()
    await expect(dialog.getByRole('article').first()).toContainText('未投递')
    expect(received.map((call) => call.method)).toEqual(Array(3).fill('SendStreamingMessage'))
  } finally {
    await stop()
    await dispose()
  }
})

test('读取附件时切换示例只发送确认后的草稿，分片文件在接收和回看时一致', async ({ page }) => {
  const { base, post, dispose } = await gatewaySpace(page.request, '文件收发')
  const example = '将附件整理成归档文件'
  const service = {
    ...card,
    defaultInputModes: ['text/plain', 'application/octet-stream'],
    skills: [{ ...card.skills[0], examples: [example] }],
  }
  const ids = { taskId: randomUUID(), contextId: randomUUID() }
  const chunks = Array.from({ length: 64 }, (_, i) => Buffer.alloc(64 * 1024, i))
  const received: unknown[] = []
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST')
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(service))
    const { id, params } = (await json(req)) as {
      id: string
      params: { message: { parts: unknown[] } }
    }
    received.push(params.message.parts)
    res.setHeader('Content-Type', 'text/event-stream')
    const emit = (result: object) =>
      res.write('data: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n')
    emit({
      task: { id: ids.taskId, contextId: ids.contextId, status: { state: 'TASK_STATE_WORKING' } },
    })
    for (const [i, bytes] of chunks.entries()) {
      const artifact = {
        artifactId: 'archive',
        parts: [{ raw: bytes.toString('base64'), filename: 'archive.bin' }],
      }
      emit({
        artifactUpdate: { ...ids, artifact, append: i > 0, lastChunk: i === chunks.length - 1 },
      })
    }
    emit({ statusUpdate: { ...ids, status: { state: 'TASK_STATE_COMPLETED' } } })
    res.end()
  }).listen(Number(new URL(origin).port), '127.0.0.1')
  await once(server, 'listening')
  try {
    await post(base + '/registry', { cardUrl: origin + '/card' })
    await page.goto('/workspace')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('在线体验').click()
    const box = page.getByRole('dialog').getByLabel('消息', { exact: true })
    await box.fill('检查附件')
    const file = {
      name: 'input.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('abc'),
    }
    await page.getByLabel('选择文件', { exact: true }).setInputFiles(file)
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer
      File.prototype.arrayBuffer = async function () {
        File.prototype.arrayBuffer = read
        await new Promise((resume) =>
          window.addEventListener('resume-read', resume, { once: true }),
        )
        return read.call(this)
      }
    })
    await button('发送').click()
    await expect(button('读取中…')).toBeDisabled()
    await button(example).click()
    await expect(box).toHaveValue(example)
    await page.evaluate(() => window.dispatchEvent(new Event('resume-read')))
    await expect(button('发送')).toBeEnabled()
    expect(received).toHaveLength(0)
    await button('发送').click()
    const verifyFile = async () => {
      const download = page.waitForEvent('download')
      await page.getByRole('link', { name: '下载 archive.bin' }).click()
      const bytes = await readFile(await (await download).path())
      expect(bytes.equals(Buffer.concat(chunks))).toBe(true)
    }
    await verifyFile()
    await button('关闭').click()
    await button('在线体验').click()
    await verifyFile()
    expect(received).toEqual([
      [
        { text: example, mediaType: 'text/plain' },
        { raw: 'YWJj', filename: file.name, mediaType: file.mimeType },
      ],
    ])
  } finally {
    server.close()
    server.closeAllConnections()
    await dispose()
  }
})

test('任务快照中的分片报告连续排版，回看时可下载全文并在调用详情查看元数据', async ({ page }) => {
  const { base, post, dispose } = await gatewaySpace(page.request, '审稿体验')
  const service = { ...card, name: '同行评审助手' }
  const parts = [
    { text: '## 审稿意见\n\n建议作者**补充原始数据' },
    { text: '与统计方法**。\n\n- 样本量不足以支持因果推断。\n- 置信区间和检验为' },
    { text: '公式推算，未做精确复核。' },
  ]
  const artifact = {
    artifactId: 'review',
    name: '同行评审助手 · 成果',
    metadata: { sources: ['稿件附录 A'] },
    parts,
  }
  const task = {
    id: randomUUID(),
    contextId: randomUUID(),
    status: { state: 'TASK_STATE_COMPLETED' },
    artifacts: [artifact],
  }
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST')
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(service))
    const { id } = (await json(req)) as { id: string }
    res.setHeader('Content-Type', 'text/event-stream')
    res.end('data: ' + JSON.stringify({ jsonrpc: '2.0', id, result: { task } }) + '\n\n')
  }).listen(Number(new URL(origin).port), '127.0.0.1')
  await once(server, 'listening')
  try {
    await post(base + '/registry', { cardUrl: origin + '/card' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/workspace')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('在线体验').click()
    const dialog = page.getByRole('dialog')
    const log = dialog.getByRole('log')
    const shot = (name: string) =>
      dialog.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' })
    await dialog.getByLabel('消息', { exact: true }).fill('请为投稿短稿出具审稿意见。')
    await button('发送').click()
    await expect(log.getByText('补充原始数据与统计方法', { exact: true })).toBeVisible()
    await button('关闭').click()
    await button('在线体验').click()
    await expect(log.getByRole('listitem').last()).toHaveText(
      '置信区间和检验为公式推算，未做精确复核。',
    )
    await expect(log.getByText(/查看元数据/)).toBeHidden()
    const link = log.getByRole('link', { name: /^下载/ })
    await expect(link).toHaveCount(1)
    await shot('review')
    const download = page.waitForEvent('download')
    await link.click()
    expect(await readFile(await (await download).path(), 'utf8')).toBe(
      parts.map((p) => p.text).join(''),
    )
    await button('调用详情').click()
    const details = log.locator('[data-call-details]')
    await details.getByText(/查看元数据/).click()
    await expect(details.locator('pre')).toContainText('稿件附录 A')
    await shot('metadata')
  } finally {
    server.close()
    server.closeAllConnections()
    await dispose()
  }
})

test('后台会话等待期间不重复下载附件，追加分片和完成状态只同步新内容', async ({ page }) => {
  await checkBackground(page, false)
})

test('后台会话等待期间收紧留存，完成后也不能恢复正文和附件', async ({ page }) => {
  await checkBackground(page, true)
})

async function checkBackground(page: Page, expire: boolean) {
  test.setTimeout(45000)
  const { base, post, dispose } = await gatewaySpace(page.request, '后台同步')
  const ids = { taskId: randomUUID(), contextId: randomUUID() }
  const raw = Buffer.alloc(96 * 1024, 42).toString('base64')
  const step = Promise.withResolvers<void>()
  const tail = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  let received = 0
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST')
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(card))
    const { id } = (await json(req)) as { id: string }
    received++
    res.setHeader('Content-Type', 'text/event-stream')
    const emit = (result: object) =>
      res.write('data: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n')
    const file = { raw, filename: 'report.bin', mediaType: 'application/octet-stream' }
    const summary = (text: string) => ({ artifactId: 'summary', parts: [{ text }] })
    emit({
      task: {
        id: ids.taskId,
        contextId: ids.contextId,
        status: { state: 'TASK_STATE_WORKING' },
        artifacts: [{ artifactId: 'file', parts: [file] }, summary('发现')],
      },
    })
    await step.promise
    emit({ artifactUpdate: { ...ids, artifact: summary('三项'), append: true } })
    await tail.promise
    emit({
      artifactUpdate: { ...ids, artifact: summary('待处理问题'), append: true, lastChunk: true },
    })
    await finish.promise
    emit({ statusUpdate: { ...ids, status: { state: 'TASK_STATE_COMPLETED' } } })
    res.end()
  }).listen(Number(new URL(origin).port), '127.0.0.1')
  await once(server, 'listening')
  try {
    const { id } = await post(base + '/registry', { cardUrl: origin + '/card' })
    await page.goto('/workspace')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('在线体验').click()
    const log = page.getByRole('dialog').getByRole('log')
    await page.getByRole('dialog').getByLabel('消息', { exact: true }).fill('开始检查')
    await button('发送').click()
    await expect(log).toContainText('report.bin')
    await button('关闭').click()
    const history = base + '/agents/' + id + '/playground/conversations'
    const [chat] = (await (await page.request.get(history)).json()).items
    const url = history + '/' + chat.id
    // 记录全部后台读取，避免增量更新后又下载整页而测试仍然通过。
    const polls: { phase: string; response: Response }[] = []
    let phase = 'initial'
    const capture = (response: Response) => {
      if (new URL(response.url()).pathname === url) polls.push({ phase, response })
    }
    page.on('response', capture)
    await button('在线体验').click()
    await expect(log).toContainText('report.bin')
    await expect(log.getByText('发现', { exact: true })).toBeVisible()
    await expect.poll(() => polls.length, { timeout: 10000 }).toBeGreaterThanOrEqual(3)
    phase = 'append'
    step.resolve()
    await expect(log.getByText('发现三项', { exact: true })).toBeVisible()
    phase = 'lastChunk'
    tail.resolve()
    const summary = log.getByText('发现三项待处理问题', { exact: true })
    await expect(summary).toBeVisible()
    await expect(log).toContainText('report.bin')
    if (expire) {
      phase = 'expire'
      const policy = await page.request.patch(base + '/retention', {
        headers,
        data: { retentionSeconds: 0, revision: 0 },
      })
      expect(policy.ok()).toBe(true)
      await expect(log).toContainText('正文已到期')
      await expect(log).not.toContainText(/report.bin|发现三项待处理问题/)
    }
    phase = 'complete'
    finish.resolve()
    await expect(log).toContainText('任务 · 已完成')
    page.off('response', capture)
    if (expire) await expect(log).not.toContainText(/report.bin|发现三项待处理问题/)
    else {
      await expect(summary).toBeVisible()
      await expect(log).toContainText('report.bin')
    }
    expect(received).toBe(1)
    const samples = await Promise.all(
      polls.map(async ({ phase, response }) => ({
        phase,
        status: response.status(),
        bytes: response.status() === 304 ? 0 : (await response.body()).length,
      })),
    )
    const path = test.info().outputPath('polling.json')
    await writeFile(path, JSON.stringify(samples, null, 2), 'utf8')
    await test.info().attach('polling.json', { path, contentType: 'application/json' })
    expect(samples.slice(0, 3).map((sample) => sample.status)).toEqual([200, 304, 304])
    expect(samples[0].bytes).toBeGreaterThan(raw.length)
    const updates = samples.filter((s) => s.bytes > 0).map((s) => s.phase)
    expect(updates).toEqual(expect.arrayContaining(['append', 'lastChunk', 'complete']))
    for (const { response } of polls)
      expect(response.headers()['cache-control']).toContain('no-store')
    for (const sample of samples.slice(1)) expect(sample.bytes, sample.phase).toBeLessThan(4096)
  } finally {
    step.resolve()
    tail.resolve()
    finish.resolve()
    server.close()
    server.closeAllConnections()
    await dispose()
  }
}

test('桌面对话分清补充输入、执行进度和最终产物，回看时不重复发送', async ({ page }) => {
  const { base, post, dispose } = await gatewaySpace(page.request, '周报试用')
  const example = '帮我整理一份售后反馈周报'
  const question = '要统计哪一周的反馈？'
  const report = '**12 月 21 日至 25 日**\n\n- 配送延迟 18 条\n- 包装破损 9 条\n- 其他问题 5 条'
  const skill = { ...card.skills[0], examples: [example] }
  const service = {
    ...card,
    name: '周报助手',
    description: '汇总售后反馈，整理主要问题，生成可下载的周报。',
    skills: [skill],
  }
  const ids = { taskId: randomUUID(), contextId: randomUUID() }
  const task = { id: ids.taskId, contextId: ids.contextId }
  const status = (state: string, text: string) => ({
    state,
    message: { role: 'ROLE_AGENT', messageId: randomUUID(), ...ids, parts: [{ text }] },
  })
  const finish = Promise.withResolvers<void>()
  const received: unknown[] = []
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') return res.end(JSON.stringify(service))
    let body = ''
    for await (const chunk of req.setEncoding('utf8')) body += chunk
    const { id, params } = JSON.parse(body)
    received.push(params.message)
    res.setHeader('Content-Type', 'text/event-stream')
    const emit = (result: object) =>
      res.write('data: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n')
    if (!params.message.taskId) {
      emit({ task: { ...task, status: status('TASK_STATE_INPUT_REQUIRED', question) } })
      return res.end()
    }
    emit({ task: { ...task, status: status('TASK_STATE_WORKING', '正在检索售后记录…') } })
    emit({
      statusUpdate: {
        ...ids,
        status: status('TASK_STATE_WORKING', '已找到 32 条反馈，正在分类。'),
      },
    })
    await finish.promise
    const artifact = {
      artifactId: 'report',
      name: '售后反馈周报',
      parts: [{ filename: '售后反馈周报.md', mediaType: 'text/markdown', text: report }],
    }
    emit({ artifactUpdate: { ...ids, artifact, lastChunk: true } })
    emit({
      statusUpdate: {
        ...ids,
        status: status('TASK_STATE_COMPLETED', '周报已生成。配送延迟占比最高，共 18 条。'),
      },
    })
    res.end()
  }).listen(Number(new URL(origin).port), '127.0.0.1')
  await once(server, 'listening')
  try {
    await post(base + '/registry', { cardUrl: origin + '/card' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/workspace')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('在线体验').click()
    const dialog = page.getByRole('dialog', { name: /在线体验/ })
    const log = dialog.getByRole('log')
    const box = dialog.getByRole('textbox', { name: '消息', exact: true })
    const shot = (name: string) =>
      dialog.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' })
    await expect(button('发送')).toBeDisabled()
    await button(example).click()
    await expect(box).toBeFocused()
    await expect(box).toHaveValue(example)
    expect(received).toHaveLength(0)
    await button('发送').click()
    await expect(log.getByText(question)).toBeVisible()
    await expect(button('继续任务')).toBeDisabled()
    await expect(button('查询任务结果')).toHaveCount(0)
    await shot('input')
    await button('任务详情').click()
    await expect(button('查询任务结果')).toBeVisible()
    const raw = log.getByText(/原始请求与响应/)
    await expect(raw).toBeVisible()
    await expect(log.locator('pre')).toHaveCount(0)
    await button('任务详情').click()
    await box.fill('12 月 21 日到 25 日。')
    await button('继续任务').click()
    await expect(log.getByText('已找到 32 条反馈，正在分类。')).toBeVisible()
    expect(received[1]).toMatchObject(ids)
    await expect(log.getByText('正在检索售后记录…')).toBeHidden()
    await expect(log.getByText('已回复')).toBeVisible()
    await expect(button('取消任务')).toBeVisible()
    await shot('working')
    finish.resolve()
    await expect(log.getByText(/周报已生成/)).toBeVisible()
    await expect(log.getByText(/正在分类/)).toBeHidden()
    await expect(log.getByText('任务 · 等待补充输入')).toBeHidden()
    await expect(log.getByText('包装破损 9 条')).toBeVisible()
    await shot('completed')
    const download = page.waitForEvent('download')
    await log.getByRole('link', { name: '下载 售后反馈周报.md' }).click()
    expect(await readFile(await (await download).path(), 'utf8')).toBe(report)
    await button('关闭').click()
    await button('在线体验').click()
    await expect(log.getByText(/周报已生成/)).toBeVisible()
    await expect(log.getByText(/正在分类/)).toBeHidden()
    await expect(log.getByRole('article')).toHaveCount(2)
    const details = log.getByRole('article').first().getByRole('button', { name: '调用详情' })
    await details.focus()
    await details.press('Enter')
    await raw.click()
    await expect(log.locator('pre').last()).toContainText('TASK_STATE_INPUT_REQUIRED')
    await details.press('Enter')
    await expect(log.locator('pre')).toHaveCount(0)
    await button('执行过程 · 2').click()
    await expect(log.getByText('正在检索售后记录…')).toBeVisible()
    await expect(log.getByText(/正在分类/)).toBeVisible()
    expect(received).toHaveLength(2)
  } finally {
    finish.resolve()
    server.close()
    server.closeAllConnections()
    await dispose()
  }
})

test('离开会话后后台继续接收，上游断流后恢复，远端确认后才显示取消', async ({ page, browser }) => {
  test.setTimeout(60000)
  const task = {
    id: randomUUID(),
    contextId: randomUUID(),
    status: { state: 'TASK_STATE_WORKING' },
  }
  const ids = { taskId: task.id, contextId: task.contextId }
  const report = (text: string) => ({
    artifactId: 'report',
    name: '任务进度',
    parts: [{ text, mediaType: 'text/plain' }],
  })
  const received: { method: string; id?: string }[] = []
  let append: () => void
  let disconnect: () => void
  const confirmation = Promise.withResolvers<void>()
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') return res.end(JSON.stringify(card))
    if (
      req.url !== '/rpc' ||
      req.headers['a2a-version'] !== '1.0' ||
      req.headers.cookie ||
      req.headers['x-shunhua-conversation-id']
    )
      return res.writeHead(400).end()
    let body = ''
    for await (const chunk of req.setEncoding('utf8')) body += chunk
    const { id, method, params } = JSON.parse(body)
    received.push({ method, id: params.id })
    const frame = (result: object) => JSON.stringify({ jsonrpc: '2.0', id, result })
    if (method === 'GetTask') return res.end(frame({ ...task, artifacts: [report('已查询进度')] }))
    if (method === 'CancelTask') {
      await confirmation.promise
      return res.end(frame({ ...task, status: { state: 'TASK_STATE_CANCELED' } }))
    }
    res.setHeader('Content-Type', 'text/event-stream')
    const emit = (result: object) => res.write('data: ' + frame(result) + '\n\n')
    if (method === 'SendStreamingMessage') {
      emit({ task })
      emit({ artifactUpdate: { ...ids, artifact: report('首次分块') } })
      append = () =>
        emit({ artifactUpdate: { ...ids, append: true, artifact: report('与离线增量') } })
    } else if (method === 'SubscribeToTask') {
      const index = received.filter((call) => call.method === 'SubscribeToTask').length
      emit({ task: { ...task, artifacts: [report('订阅快照' + index)] } })
      emit({ artifactUpdate: { ...ids, append: true, artifact: report('与增量') } })
    }
    disconnect = () => res.destroy()
  }).listen(Number(new URL(origin).port), '127.0.0.1')
  await once(server, 'listening')
  const post = (url: string, data: object) => page.request.post(url, { headers, data })
  let path = ''
  try {
    await register(page, {
      name: '任务体验成员',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const { id: space } = await (await post('/api/spaces', { name: '任务验收' })).json()
    const registry = '/api/spaces/' + space + '/registry'
    const { id } = await (await post(registry, { cardUrl: origin + '/card' })).json()
    path = registry + '/' + id
    await page.goto('/workspace')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('任务验收').click()
    await button('智能体').click()
    await button('在线体验').click()
    const dialog = page.getByRole('dialog')
    const log = dialog.getByRole('log')
    await dialog.getByLabel('消息', { exact: true }).fill('开始任务')
    await button('发送').click()
    await expect(log).toContainText('首次分块')
    const api = '/api/spaces/' + space
    const endpoint = api + '/agents/' + id + '/playground'
    const history = endpoint + '/conversations'
    const {
      items: [saved],
    } = await (await page.request.get(history)).json()
    expect(saved).toMatchObject({ title: '开始任务', execution: 'running' })
    const detail = history + '/' + saved.id
    expect(await (await page.request.get(detail)).json()).toMatchObject({
      contextId: task.contextId,
      activeTaskId: task.id,
      execution: 'running',
    })
    const guest = await browser.newPage()
    try {
      const email = randomUUID() + '@example.test'
      await register(guest, { email, name: '另一名成员', password: randomUUID() })
      await post(api + '/invitations', { email })
      const invitation = (await (await guest.request.get('/api/me')).json()).invitations[0]
      await guest.request.post(api + '/invitations/' + invitation.id + '/accept', { headers })
      expect((await (await guest.request.get(history)).json()).items).toEqual([])
      expect((await guest.request.get(detail)).status()).toBe(404)
      const invalid = await guest.request.post(endpoint, {
        headers: { ...headers, 'A2A-Version': '1.0', 'X-Shunhua-Conversation-Id': saved.id },
        data: {
          jsonrpc: '2.0',
          id: 1,
          method: 'SendMessage',
          params: {
            message: { role: 'ROLE_USER', messageId: randomUUID(), parts: [{ text: '错误归属' }] },
          },
        },
      })
      expect((await invalid.json()).error.code).toBe(-32001)
    } finally {
      await guest.close()
    }
    await button('新对话').click()
    await expect(log).not.toContainText('开始任务')
    await button('关闭').click()
    append!()
    await expect.poll(async () => (await page.request.get(detail)).text()).toContain('与离线增量')
    await button('在线体验').click()
    await expect(log).toContainText('开始任务')
    await expect(log.getByText('首次分块与离线增量', { exact: true })).toBeVisible()
    await expect(log.locator('article')).toHaveCount(1)
    expect(received).toEqual([{ method: 'SendStreamingMessage', id: undefined }])
    // 关闭面板后切断上游，由后台主动恢复，浏览器没有参与查询或订阅。
    await button('关闭').click()
    disconnect!()
    await expect
      .poll(async () => (await page.request.get(detail)).text(), { timeout: 10000 })
      .toContain('与增量')
    await button('在线体验').click()
    await expect(log.getByText('订阅快照1与增量', { exact: true })).toBeVisible()
    disconnect!()
    await expect(dialog).toContainText('连接状态未知', { timeout: 10000 })
    await expect(log).toContainText('任务 · 处理中')
    await button('查询任务结果').click()
    await expect(log.getByText('订阅快照2与增量', { exact: true })).toBeVisible({ timeout: 10000 })
    disconnect!()
    await expect(dialog).toContainText('连接状态未知', { timeout: 10000 })
    // 连续三次流中断后先做无业务的恢复探测。重订阅只能由用户发起。
    const service = api + '/agents/' + id
    const health = async () => (await (await page.request.get(service)).json()).health
    expect((await health()).lastCall.failure).toBe('CONNECTION')
    expect((await post(service + '/check', {})).ok()).toBe(true)
    expect((await health()).rpc).toBe('OK')
    expect(received).toHaveLength(5)
    await button('恢复接收').click()
    await expect(log.getByText('订阅快照3与增量', { exact: true })).toBeVisible()
    await expect(log).not.toContainText('已查询进度')
    await button('取消任务').click()
    await expect.poll(() => received.at(-1)?.method).toBe('CancelTask')
    await expect(log).not.toContainText('任务 · 已取消')
    expect((await (await page.request.get(detail)).json()).activeTaskId).toBe(task.id)
    confirmation.resolve()
    await expect(log).toContainText('任务 · 已取消')
    expect(await (await page.request.get(detail)).json()).toMatchObject({
      contextId: task.contextId,
      activeTaskId: null,
      taskState: 'TASK_STATE_CANCELED',
      execution: 'idle',
    })
    await expect(button('恢复接收')).toHaveCount(0)
    await expect(button('取消任务')).toHaveCount(0)
    expect(received).toEqual([
      { method: 'SendStreamingMessage', id: undefined },
      { method: 'GetTask', id: task.id },
      { method: 'SubscribeToTask', id: task.id },
      { method: 'GetTask', id: task.id },
      { method: 'SubscribeToTask', id: task.id },
      { method: 'SubscribeToTask', id: task.id },
      { method: 'CancelTask', id: task.id },
    ])
    await button('关闭').click()
    await button('在线体验').click()
    await expect(log).toContainText('任务 · 已取消')
    await expect(log.locator('article')).toHaveCount(1)
    expect(received).toHaveLength(7)
    await button('新对话').click()
    await expect(log).not.toContainText('开始任务')
    await page.setViewportSize({ width: 390, height: 844 })
    await button('历史会话').click()
    await page
      .getByRole('navigation', { name: '历史会话' })
      .getByRole('button', { name: /开始任务/ })
      .click()
    await expect(log).toContainText('任务 · 已取消')
    expect(received).toHaveLength(7)
    const { items } = await (await page.request.get('/api/spaces/' + space + '/invocations')).json()
    expect(items).toEqual(
      expect.arrayContaining(
        received.map(({ method }) => expect.objectContaining({ method, targetId: id })),
      ),
    )
  } finally {
    confirmation.resolve()
    if (path) await page.request.delete(path, { headers })
    server.close()
    server.closeAllConnections()
  }
})

test('首帧前关闭浏览器后仍可取回结果，未知结果与撤权均不重发', async ({ page, browser }) => {
  test.setTimeout(60000)
  const finish = Promise.withResolvers<void>()
  let disconnected = false
  const received: string[] = []
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') return res.end(JSON.stringify(card))
    let body = ''
    for await (const chunk of req.setEncoding('utf8')) body += chunk
    const { id, method, params } = JSON.parse(body)
    received.push(method)
    const text = params.message?.parts[0].text
    const frame = (result: object) => JSON.stringify({ jsonrpc: '2.0', id, result })
    if (text === '延迟回复') {
      await finish.promise
      return res.end(
        frame({
          message: {
            role: 'ROLE_AGENT',
            messageId: randomUUID(),
            parts: [{ text: '后台已收到结果' }],
          },
        }),
      )
    }
    if (text === '即将撤权') {
      res.once('close', () => {
        disconnected = true
      })
      res.setHeader('Content-Type', 'text/event-stream')
      const task = {
        id: randomUUID(),
        contextId: randomUUID(),
        status: { state: 'TASK_STATE_WORKING' },
      }
      res.write('data: ' + frame({ task }) + '\n\n')
      return
    }
    res.destroy()
  }).listen(Number(new URL(origin).port), '127.0.0.1')
  await once(server, 'listening')
  const owner = await browser.newPage()
  const post = (url: string, data: object) => owner.request.post(url, { headers, data })
  let path = ''
  try {
    const email = randomUUID() + '@example.test'
    await register(owner, {
      email: randomUUID() + '@example.test',
      name: '任务管理员',
      password: randomUUID(),
    })
    await register(page, { email, name: '体验成员', password: randomUUID() })
    const { id: space } = await (await post('/api/spaces', { name: '后台验收' })).json()
    const root = '/api/spaces/' + space
    await post(root + '/invitations', { email })
    const { user, invitations } = await (await page.request.get('/api/me')).json()
    await page.request.post(root + '/invitations/' + invitations[0].id + '/accept', { headers })
    const { id } = await (await post(root + '/registry', { cardUrl: origin + '/card' })).json()
    path = root + '/registry/' + id
    const history = root + '/agents/' + id + '/playground/conversations'
    const latest = async () => (await (await page.request.get(history)).json()).items[0]
    const open = async (view: Page) => {
      await view.goto('/workspace')
      await view.getByRole('button', { name: '后台验收', exact: true }).click()
      await view.getByRole('button', { name: '智能体', exact: true }).click()
      await view.getByRole('button', { name: '在线体验' }).click()
    }
    const send = async (view: Page, text: string) => {
      await view.getByRole('dialog').getByLabel('消息', { exact: true }).fill(text)
      await view.getByRole('button', { name: '发送', exact: true }).click()
    }

    const tab = await browser.newPage({ storageState: await page.context().storageState() })
    try {
      await open(tab)
      await tab.getByRole('button', { name: '响应设置' }).click()
      await tab.getByRole('checkbox', { name: '流式响应' }).uncheck()
      await tab.keyboard.press('Escape')
      await send(tab, '延迟回复')
      await expect.poll(() => received).toEqual(['SendMessage'])
      expect(await latest()).toMatchObject({ title: '延迟回复', execution: 'running' })
    } finally {
      await tab.close()
    }
    finish.resolve()
    await expect.poll(latest).toMatchObject({ execution: 'idle' })
    await open(page)
    const dialog = page.getByRole('dialog')
    const log = dialog.getByRole('log')
    const reset = dialog.getByRole('button', { name: '新对话' })
    await expect(log).toContainText('后台已收到结果')
    await reset.click()
    await send(page, '无编号断流')
    await expect.poll(latest).toMatchObject({ title: '无编号断流', execution: 'unknown' })
    await expect(dialog).toContainText('执行结果未知')
    await open(page)
    await expect(dialog).toContainText('执行结果未知')
    await expect(dialog.getByRole('button', { name: '取消任务' })).toHaveCount(0)
    await reset.click()
    await send(page, '即将撤权')
    await expect(log).toContainText('任务 · 处理中')
    const detail = history + '/' + (await latest()).id
    await open(page)
    await expect(log).toContainText('即将撤权')
    const snapshot = await page.request.get(detail)
    const tag = snapshot.headers().etag
    expect(tag).toBeTruthy()
    const { invocations } = await snapshot.json()
    const sequence = invocations.at(-1).sequence
    expect(sequence).toBe(2)
    const sync = (after = sequence, viewer = page) =>
      viewer.request.get(detail, { params: { after }, headers: { 'If-None-Match': tag } })
    const unchanged = await sync()
    expect(unchanged.status()).toBe(304)
    expect(await unchanged.body()).toHaveLength(0)
    // 版本与本地末帧不匹配时应重新读取整页。空间所有者也不能读取其他人的个人会话。
    const mismatch = await sync(sequence - 1)
    expect(mismatch.status()).toBe(200)
    expect((await mismatch.json()).invocations).toEqual(invocations)
    expect((await sync(sequence, owner)).status()).toBe(404)
    expect((await owner.request.delete(root + '/members/' + user.id, { headers })).ok()).toBe(true)
    expect((await sync()).status()).toBe(403)
    await expect.poll(() => disconnected, { timeout: 10000 }).toBe(true)
    await expect(dialog.getByText('即将撤权', { exact: true })).toHaveCount(0, { timeout: 10000 })
    expect(received).toEqual(['SendMessage', 'SendStreamingMessage', 'SendStreamingMessage'])
  } finally {
    finish.resolve()
    if (path) await owner.request.delete(path, { headers })
    await owner.close()
    server.close()
    server.closeAllConnections()
  }
})
