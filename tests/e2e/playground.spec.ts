import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { expect, test, type Locator } from '@playwright/test'
import { mediaCard, mediaRpc } from './card-source.js'
import { register } from './signup.js'
import { checkCanvas } from './canvas.js'

async function replaceJson(editor: Locator, value: string) {
  await editor.click()
  await editor.press('ControlOrMeta+a')
  if (value) await editor.page().keyboard.insertText(value)
  else await editor.press('Backspace')
}

test('智能体声明优先，按技能补充表单并核对上游实际收到的数据', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(60000)
  const mediaType = 'application/vnd.search+json'
  const schema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      topic: { type: 'string', title: '主题' },
      count: { type: 'integer', minimum: 1 },
    },
    required: ['topic', 'count'],
  }
  const schemas = [{ mediaType, schema }]
  const card = {
    name: '输入验证',
    description: '核对数据',
    version: '1',
    supportedInterfaces: [{ protocolVersion: '1.0', protocolBinding: 'JSONRPC', url: mediaRpc }],
    capabilities: {
      extensions: [
        {
          uri: 'https://a2a-protocol.org/extensions/media-type-schemas/v1',
          params: {
            schemas,
            skills: [{ skillId: 'search', canonicalInputMode: mediaType }],
            private: 'hidden-param',
          },
        },
      ],
    },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [
      {
        id: 'search',
        name: '检索',
        tags: [],
        description: '按主题查询',
        inputModes: ['application/json', mediaType],
      },
      { id: 'invite', name: '邀请', tags: [], description: '查询邀请' },
      {
        id: 'other',
        name: '其他',
        tags: [],
        description: '需要 topic',
        examples: ['{"topic":"信息"}'],
        inputModes: ['application/json'],
      },
    ],
  }
  const received: unknown[] = []
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') return res.end(JSON.stringify(card))
    let body = ''
    for await (const chunk of req.setEncoding('utf8')) body += chunk
    const { id, params } = JSON.parse(body)
    received.push(params.message.parts)
    const message = { role: 'ROLE_AGENT', messageId: randomUUID(), parts: [{ text: '已收到' }] }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { message } }))
  }).listen(Number(new URL(mediaCard).port), '127.0.0.1')
  await once(server, 'listening')
  const headers = { 'X-Shunhua': 'web' }
  let path = ''
  try {
    await register(page, {
      name: '负责人',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const post = (url: string, data: object) => page.request.post(url, { headers, data })
    const { id: space } = await (await post('/api/spaces', { name: '表单验收' })).json()
    const registry = '/api/spaces/' + space + '/registry'
    const { id } = await (await post(registry, { cardUrl: mediaCard })).json()
    path = registry + '/' + id
    const details = async () =>
      (await page.request.get('/api/spaces/' + space + '/agents/' + id)).json()
    const initial = await details()
    expect(JSON.stringify(initial)).not.toContain('hidden-param')
    const data = { schema, mediaType, skillId: 'search', syncedAt: initial.syncedAt }
    expect((await page.request.put(path + '/forms', { headers, data })).status()).toBe(409)
    const edit = (schema: unknown) =>
      page.request.put(path + '/forms', {
        headers,
        data: {
          ...data,
          skillId: 'invite',
          mediaType: 'application/json',
          schema,
        },
      })
    expect((await edit({ ...schema, required: ['missing'] })).status()).toBe(400)
    expect((await edit({ ...schema, title: 'shu_user_' + 'a'.repeat(43) })).status()).toBe(400)
    expect((await edit(schema)).ok()).toBe(true)
    expect((await edit(null)).ok()).toBe(true)
    expect((await details()).forms).toEqual(initial.forms)
    await page.goto('/workspace')
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await click('表单验收')
    await click('智能体')
    await click('管理')
    await click('试用表单')
    const editor = page.getByRole('textbox', { name: '输入 JSON Schema' })
    await page.getByRole('combobox', { name: '表单格式' }).click()
    await page.getByRole('option', { name: mediaType, exact: true }).click()
    await expect(editor).toHaveAttribute('aria-readonly', 'true')
    await page.getByRole('combobox', { name: '配置技能' }).click()
    await page.getByRole('option', { name: '邀请 · invite', exact: true }).click()
    await replaceJson(
      editor,
      JSON.stringify({
        type: 'object',
        properties: { code: { type: 'string' } },
        required: ['code'],
      }),
    )
    await click('保存表单')
    await expect(editor).not.toBeVisible()
    await page.keyboard.press('Escape')
    await click('在线体验')
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('试用技能')).toHaveCount(0)
    await click('添加 JSON')
    const select = dialog.getByRole('combobox', { name: 'JSON 格式' })
    const json = dialog.getByRole('textbox', { name: 'JSON', exact: true })
    const log = dialog.getByRole('log')
    await expect(dialog).toContainText('智能体声明')
    await expect(select).toHaveText(mediaType)
    await click('发送')
    await expect(dialog.getByRole('alert')).toContainText('必填')
    await click('编辑 JSON')
    await replaceJson(json, '{"topic":"测试","count":"3"}')
    await click('发送')
    await expect(dialog.getByRole('alert')).toContainText('count')
    expect(received).toEqual([])
    await replaceJson(json, '{"topic":"测试"}')
    await click('切换到表单')
    await expect(dialog.getByLabel('主题')).toHaveValue('测试')
    await dialog.getByLabel('count').fill('3')
    await click('发送')
    await expect(log).toContainText('已收到')
    expect(received).toEqual([[{ mediaType, data: { topic: '测试', count: 3 } }]])
    await click('新对话')
    await click('添加 JSON')
    await select.click()
    await page.getByRole('option', { name: '邀请 · application/json', exact: true }).click()
    await expect(dialog).toContainText('注册者补充')
    await dialog.getByLabel('code').fill('001')
    await click('发送')
    await expect(log).toContainText('已收到')
    expect(received.at(-1)).toEqual([{ mediaType: 'application/json', data: { code: '001' } }])
    await click('新对话')
    await click('添加 JSON')
    await select.click()
    await page.getByRole('option', { name: 'application/json', exact: true }).click()
    await expect(json).toBeVisible()
    await expect(dialog.getByLabel('topic')).toHaveCount(0)
    await replaceJson(json, '{"custom":false}')
    await click('发送')
    await expect(log).toContainText('已收到')
    expect(received.at(-1)).toEqual([{ mediaType: 'application/json', data: { custom: false } }])
    await click('关闭')
    await checkCanvas(page, received)
    expect((await post(path + '/sync', {})).ok()).toBe(true)
    expect((await edit(null)).status()).toBe(409)
    expect((await details()).forms).toHaveLength(2)
    card.skills[1].inputModes = ['application/json']
    schemas.push({ mediaType: 'application/json', schema })
    expect((await post(path + '/sync', {})).ok()).toBe(true)
    expect((await details()).forms).toEqual([
      { mediaType, preferredFor: 'search', schema },
      { mediaType: 'application/json', schema },
    ])
  } finally {
    if (path) await page.request.delete(path, { headers })
    server.close()
  }
})

test('从技能示例提交混合内容，普通和流式任务续接后下载相同产物', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(60000)
  const token = randomUUID()
  const outputModes = ['application/json', 'image/png', 'application/octet-stream']
  const card = {
    name: '多格式服务',
    description: '核对协议内容',
    version: '1',
    supportedInterfaces: [{ protocolVersion: '1.0', protocolBinding: 'JSONRPC', url: mediaRpc }],
    securitySchemes: { auth: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
    securityRequirements: [{ schemes: { auth: {} } }],
    capabilities: { streaming: true },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [
      { id: 'chat', name: '问答', tags: [], description: '普通对话', examples: ['你好'] },
      {
        id: 'mix',
        name: '文件处理',
        tags: [],
        description: '处理文件',
        examples: ['分析附件'],
        inputModes: ['text/plain', 'application/json', 'application/pdf'],
        outputModes,
      },
    ],
  }
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII='
  const image = { raw: png, mediaType: 'image/png', filename: '预览.png' }
  const binary = { filename: '结果.bin', mediaType: 'application/octet-stream' }
  const input = {
    name: '文献.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(130000, 0xaf),
  }
  const received: {
    method: string
    params: { message: { parts: unknown[]; contextId?: string } }
  }[] = []
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') return res.end(JSON.stringify(card))
    if (
      req.headers.authorization !== 'Bearer ' + token ||
      req.headers.cookie ||
      req.headers['a2a-version'] !== '1.0'
    )
      return res.writeHead(401).end()
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    const { id, method, params } = JSON.parse(body)
    received.push({ method, params })
    const stream = method === 'SendStreamingMessage'
    const frame = (result: object) => {
      const json = JSON.stringify({ jsonrpc: '2.0', id, result })
      res.write(stream ? 'data: ' + json + '\n\n' : json)
    }
    if (stream) res.setHeader('Content-Type', 'text/event-stream')
    const { message } = params
    const contextId = message.contextId || randomUUID()
    const taskId = message.taskId || randomUUID()
    const reply = { role: 'ROLE_AGENT', messageId: randomUUID(), contextId }
    const task = { id: taskId, contextId }
    if (message.parts[0].text === '你好') {
      frame({
        message: {
          ...reply,
          parts: [
            { text: '## 分析结果\n\n**已核对**', mediaType: 'text/markdown' },
            { data: { answer: 42 } },
            { url: 'javascript:alert(1)' },
          ],
        },
      })
    } else if (!message.taskId) {
      frame({
        task: {
          ...task,
          status: {
            state: 'TASK_STATE_INPUT_REQUIRED',
            message: { ...reply, taskId, parts: [{ text: '请补充参数' }] },
          },
        },
      })
    } else {
      const status = { state: 'TASK_STATE_COMPLETED' }
      const artifact = { artifactId: 'report', name: '处理结果' }
      const parts = [{ data: { pages: 3 } }, image]
      if (stream) {
        frame({ task: { ...task, status: { state: 'TASK_STATE_WORKING' } } })
        frame({
          artifactUpdate: {
            taskId,
            contextId,
            artifact: { ...artifact, parts: [...parts, { ...binary, raw: 'AP8=' }] },
          },
        })
        frame({
          artifactUpdate: {
            taskId,
            contextId,
            append: true,
            lastChunk: true,
            artifact: { ...artifact, parts: [{ raw: 'AQI=' }] },
          },
        })
        frame({ statusUpdate: { taskId, contextId, status } })
      } else {
        frame({
          task: {
            ...task,
            status,
            artifacts: [{ ...artifact, parts: [...parts, { ...binary, raw: 'AP8BAg==' }] }],
          },
        })
      }
    }
    res.end()
  }).listen(Number(new URL(mediaCard).port), '127.0.0.1')
  await once(server, 'listening')
  const headers = { 'X-Shunhua': 'web' }
  const post = (url: string, data: object) => page.request.post(url, { headers, data })
  let path = ''
  try {
    await register(page, {
      name: '试用成员',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const { id: space } = await (await post('/api/spaces', { name: '混合试用' })).json()
    const registry = '/api/spaces/' + space + '/registry'
    const { id } = await (
      await post(registry, {
        cardUrl: mediaCard,
        upstream: { mode: 'bearer', url: mediaRpc, token },
      })
    ).json()
    path = registry + '/' + id
    await page.goto('/workspace')
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await click('混合试用')
    await expect(page.getByRole('heading', { name: '发起第一次调用' })).toBeVisible()
    await click('在线体验')
    const dialog = page.getByRole('dialog')
    const log = dialog.getByRole('log')
    const stream = dialog.getByRole('checkbox', { name: '流式响应' })
    await click('响应设置')
    await stream.uncheck()
    await page.keyboard.press('Escape')
    await expect(dialog.getByRole('textbox', { name: 'JSON', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '添加文件' })).toBeVisible()
    await click('你好')
    await click('代码调用')
    await expect(dialog.getByText(/调用示例 · JSON-RPC/)).toBeVisible()
    await click('返回对话')
    await expect(dialog.getByLabel('消息', { exact: true })).toHaveValue('你好')
    await click('发送')
    await expect(log).toContainText('"answer": 42')
    await click('调用详情')
    await click('在调用拓扑中定位')
    await expect(page.getByRole('button', { name: '调用拓扑', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(page.locator('.react-flow__edge')).toHaveCount(1)
    await click('智能体')
    await click('在线体验')
    await expect(log.getByRole('heading', { name: '分析结果' })).toBeVisible()
    await click('查看原文')
    await expect(log).toContainText('## 分析结果')
    await click('查看排版')
    await click('树形')
    await expect(log.getByText('answer', { exact: true })).toBeVisible()
    await click('原文')
    await expect(log.getByRole('link')).toHaveCount(0)
    await click('新对话')
    await expect(dialog.getByLabel('试用技能')).toHaveCount(0)
    // 两种响应走同一个受保护的业务地址。
    for (const streaming of [false, true]) {
      if (streaming) {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.emulateMedia({ colorScheme: 'dark' })
      }
      await click('响应设置')
      await stream.setChecked(streaming)
      await page.keyboard.press('Escape')
      const json = dialog.getByRole('textbox', { name: 'JSON', exact: true })
      const picker = dialog.locator('input[type=file]')
      await click('分析附件')
      await click('添加 JSON')
      await picker.setInputFiles({ ...input, name: 'a.png', mimeType: 'image/png' })
      await expect(dialog.getByRole('alert')).toContainText('格式不匹配')
      await picker.setInputFiles(input)
      if (streaming) await expect(dialog.locator('.jse-theme-dark')).toHaveCount(1)
      await expect(dialog.getByLabel('消息', { exact: true })).toHaveValue('分析附件')
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await dialog.screenshot({
        path: test.info().outputPath(streaming ? 'mobile.png' : 'desktop.png'),
      })
      await replaceJson(json, '{"page":}')
      const before = received.length
      await click('发送')
      await expect(dialog.getByRole('alert')).toContainText('JSON 格式有误')
      expect(received).toHaveLength(before)
      await replaceJson(json, '')
      await click('发送')
      await expect(log).toContainText('请补充参数')
      const method = streaming ? 'SendStreamingMessage' : 'SendMessage'
      const call = received.at(-1)!
      expect(call.method).toBe(method)
      expect(call.params).not.toHaveProperty('skillId')
      expect(call.params.message).not.toHaveProperty('taskId')
      expect(call.params).not.toHaveProperty('configuration.acceptedOutputModes')
      expect(call.params.message.parts).toEqual([
        { text: '分析附件', mediaType: 'text/plain' },
        { raw: input.buffer.toString('base64'), filename: input.name, mediaType: input.mimeType },
      ])
      await click('任务详情')
      await log.getByText(/原始请求与响应/).click()
      const {
        result: { task },
      } = JSON.parse(await log.locator('pre').last().innerText())
      await click('添加 JSON')
      await replaceJson(json, '{"page": 3}')
      await click('继续任务')
      await expect(log).toContainText('任务 · 已完成')
      expect(received.at(-1)).toMatchObject({
        method,
        params: {
          message: {
            taskId: task.id,
            contextId: task.contextId,
            parts: [{ data: { page: 3 }, mediaType: 'application/json' }],
          },
        },
      })
      const artifact = log.locator('section')
      await expect(artifact).toContainText('"pages": 3')
      await expect(artifact.getByAltText('预览.png')).toHaveJSProperty('naturalWidth', 1)
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      const downloaded = page.waitForEvent('download')
      await artifact.getByRole('link', { name: '下载 结果.bin' }).click()
      const file = await downloaded
      expect(file.suggestedFilename()).toBe(binary.filename)
      expect(await readFile(await file.path())).toEqual(Buffer.from([0, 255, 1, 2]))
      const count = received.length
      await click('关闭')
      await click('在线体验')
      await expect(log).toContainText('任务 · 已完成')
      await expect(log.getByRole('link', { name: '下载 结果.bin' })).toHaveCount(1)
      expect(received).toHaveLength(count)
      await dialog.getByLabel('消息', { exact: true }).fill('你好')
      await click('发送')
      await expect(log).toContainText('"answer": 42')
      expect(received.at(-1)?.params.message.contextId).toBe(task.contextId)
      expect(received.at(-1)?.params.message).not.toHaveProperty('taskId')
      await click('新对话')
    }
  } finally {
    if (path) await page.request.delete(path, { headers })
    server.close()
  }
})
