import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test, expect } from '@playwright/test'
import { register } from './signup.js'

const origin = 'http://127.0.0.1:5201'
const agents = {
  reader: '论文研读助手',
  search: '文献检索助手',
  stats: '统计分析助手',
  review: '同行评审助手',
}
const card = (path: string) =>
  JSON.stringify({
    name: agents[path.slice(1) as keyof typeof agents],
    description: '测试服务',
    version: '1',
    supportedInterfaces: [
      { protocolBinding: 'JSONRPC', protocolVersion: '1.0', url: origin + '/rpc' },
    ],
    capabilities: { streaming: true },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [{ id: 'test', name: '分析', description: '分析输入', tags: [] }],
  })

test('多级委托在并行会话中独立观测，复访、不同分支及失败均保留直接上游', async ({
  page,
  baseURL,
}) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(60000)
  const name = '协作观测验收'
  const traceId = randomUUID().replaceAll('-', '')
  const incoming = `00-${traceId}-00f067aa0ba902b7-01`
  let forwarded = ''
  const clients: { id: string; key: string }[] = []
  const links = new Map<string, string>()
  const gate = Promise.withResolvers<void>()
  const web = { 'X-Shunhua': 'web' }
  let api = '',
    gateway = ''
  const rpc = (text: string) => ({
    jsonrpc: '2.0',
    id: randomUUID(),
    method: 'SendMessage',
    params: { message: { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text }] } },
  })
  const consult = async (
    from: number,
    to: number,
    text: string,
    link?: string,
    traceparent = incoming,
  ) => {
    const res = await fetch(gateway + clients[to].id + '/', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + clients[from].key,
        'Content-Type': 'application/json',
        'A2A-Version': '1.0',
        ...(traceparent && { traceparent }),
        ...(link && { 'X-Shunhua-Parent-Link': link }),
      },
      body: JSON.stringify(rpc(text)),
    })
    await res.text()
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') return res.end(card(req.url!))
    let body = ''
    for await (const part of req.setEncoding('utf8')) body += part
    const { id, params } = JSON.parse(body)
    const text = params.message.parts[0].text
    const link = String(req.headers['x-shunhua-invocation-link'])
    links.set(text, link)
    if (text === '课题甲' || text === '课题乙') {
      await gate.promise
      if (text === '课题甲') {
        forwarded = String(req.headers.traceparent)
        await Promise.all([
          consult(0, 1, '先查甲', link),
          consult(0, 2, '复算甲', link),
          consult(0, 3, '送审甲', link),
          consult(1, 2, '错误身份', link),
          consult(0, 1, '缺少关联', undefined, forwarded),
        ])
        // 中断追踪上下文，保留网关签发的真实委托。
        await consult(0, 1, '补查甲', link, '')
      } else await consult(0, 1, '只查乙', link)
    }
    if (text === '先查甲') await consult(1, 2, '核对甲', link)
    if (text === '核对甲') await consult(2, 0, '请研读确认', link)
    if (text === '送审甲') return res.writeHead(504).end()
    const result = {
      message: { messageId: randomUUID(), role: 'ROLE_AGENT', parts: [{ text: text + '答复' }] },
    }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  }).listen(5201, '127.0.0.1')
  await once(server, 'listening')
  try {
    await register(page, {
      name: '测试成员',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const post = (path: string, data?: object) => page.request.post(path, { headers: web, data })
    const space = (await (await post('/api/spaces', { name })).json()).id
    api = '/api/spaces/' + space
    gateway = baseURL + '/spaces/' + space + '/agents/'
    for (const role of Object.keys(agents)) {
      const { id } = await (
        await post(api + '/registry', { cardUrl: origin + '/' + role, client: true })
      ).json()
      const path = api + '/registry/' + id + '/key'
      await post(path)
      clients.push({ id, key: (await (await post(path + '/reveal')).json()).key })
    }
    const root = (text: string) =>
      page.request.post(api + '/agents/' + clients[0].id + '/playground', {
        data: rpc(text),
        headers: { ...web, 'A2A-Version': '1.0', traceparent: incoming },
      })
    const jobs = Promise.all([root('课题甲'), root('课题乙')])
    await expect.poll(() => links.size).toBe(2)
    gate.resolve()
    const [a, b] = await jobs
    const conversation = a.headers()['x-shunhua-conversation-id']
    const other = b.headers()['x-shunhua-conversation-id']
    expect(conversation).toBeTruthy()
    expect(other).toBeTruthy()
    expect(conversation).not.toBe(other)
    await consult(0, 1, '过期关联', links.get('课题甲'), forwarded)
    const get = async (path: string) => (await page.request.get(api + path)).json()
    const { items } = await get('/invocations?pageSize=20')
    expect(items).toHaveLength(12)
    const details = await Promise.all(
      items.map(({ id }: { id: string }) => get('/invocations/' + id)),
    )
    const byText = new Map(
      details.map((r) => [r.events[0].payload.params.message.parts[0].text, r]),
    )
    for (const [text, id] of [
      ['课题甲', conversation],
      ['课题乙', other],
    ]) {
      const history = await get('/agents/' + clients[0].id + '/playground/conversations/' + id)
      expect(history.invocations).toMatchObject([{ id: byText.get(text).id }])
      expect(byText.get(text)).toMatchObject({ traceId, parentInvocationId: null })
    }
    expect(byText.get('课题甲').childInvocations).toHaveLength(4)
    for (const [parent, child] of [
      ['课题甲', '先查甲'],
      ['课题甲', '补查甲'],
      ['课题甲', '复算甲'],
      ['课题甲', '送审甲'],
      ['先查甲', '核对甲'],
      ['核对甲', '请研读确认'],
      ['课题乙', '只查乙'],
    ])
      expect(byText.get(child).parentInvocationId).toBe(byText.get(parent).id)
    expect(byText.get('错误身份').parentInvocationId).toBeNull()
    for (const text of ['缺少关联', '过期关联'])
      expect(byText.get(text)).toMatchObject({
        status: 'OK',
        traceId,
        parentSpanId: byText.get('课题甲').spanId,
        parentInvocationId: null,
      })
    expect(byText.get('送审甲').status).toBe('ERROR')
    expect(byText.get('请研读确认')).toMatchObject({ failure: 'CHAIN_CYCLE', forwardedAt: null })
    expect(links.has('请研读确认')).toBe(false)
    const related = (text: string) =>
      get('/invocations?relatedTo=' + byText.get(text).id + '&pageSize=20')
    const shared = await related('课题乙')
    expect(shared.total).toBe(11)
    expect(shared.items).toHaveLength(11)
    for (const row of shared.items) expect(row.traceId).toBe(traceId)
    expect(byText.get('补查甲').traceId).not.toBe(traceId)
    const separate = await related('补查甲')
    expect(separate.total).toBe(2)
    expect(separate.items.map((r: { id: string }) => r.id).sort()).toEqual(
      [byText.get('课题甲').id, byText.get('补查甲').id].sort(),
    )
    for (const r of [...items, ...details, ...shared.items, ...separate.items]) {
      expect(r).not.toHaveProperty('conversationId')
      expect(r).not.toHaveProperty('rootInvocationId')
    }
    expect(JSON.stringify(details).includes('shl_')).toBe(false)
    await page.setViewportSize({ width: 1600, height: 1000 })
    // 入口早于默认的一小时。切换至当前会话时自动定位其真实时段。
    await page.clock.setFixedTime(new Date(Date.now() + 2 * 3600000))
    await page.goto('/workspace')
    const click = (label: string) => page.getByRole('button', { name: label, exact: true }).click()
    await click('调用拓扑')
    await click('历史会话')
    await page
      .getByRole('navigation', { name: '历史会话' })
      .getByRole('button')
      .filter({ hasText: '课题甲' })
      .click()
    await click('当前会话')
    await expect(page.getByRole('button', { name: '时间快捷选择' })).not.toHaveAttribute(
      'title',
      /至今/,
    )
    await expect(page.getByText('7 次调用', { exact: true })).toBeVisible()
    await click('时间快捷选择')
    await expect(page.getByRole('grid', { name: '日历热力图' })).toContainText(/\d+/)
    await expect(page.getByRole('button', { name: / · 7 次调用$/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByText('2 次异常', { exact: true })).toBeVisible()
    await expect(page.locator('.react-flow__edge')).toHaveCount(6)
    await page.screenshot({ path: test.info().outputPath('cycle.png'), animations: 'disabled' })
    const chat = page.getByRole('log', { name: '对话记录' })
    await chat.getByRole('button', { name: '定位到请求' }).click()
    await expect(chat.locator('[aria-current=step]')).toContainText('课题甲')
    await expect(page.locator('.react-flow__edge.selected')).toHaveCount(1)
    await click('下一事件')
    await expect(chat.locator('[aria-current=step]')).toContainText('课题甲')
    await chat.getByRole('button', { name: '定位到响应' }).click()
    await expect(chat.locator('[aria-current=step]')).toContainText('课题甲答复')
    await click('退出回放')
    await page.getByRole('button', { name: /论文研读助手 → 文献检索助手 · 2 次调用/ }).click()
    const feed = page.getByRole('complementary', { name: '通信记录' })
    await expect(feed).toContainText('先查甲')
    await expect(feed).toContainText('补查甲')
    await expect(feed).not.toContainText(/只查乙|缺少关联|过期关联/)
    await feed.getByText('先查甲', { exact: true }).click()
    await expect(feed.locator('article[aria-current="step"]')).toContainText('先查甲')
    await feed
      .locator('article[aria-current="step"]')
      .getByRole('button', { name: '详情', exact: true })
      .click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '上游调用' }).click()
    await expect(dialog).toContainText('课题甲答复')
    await dialog.getByRole('button', { name: /下游调用/ }).click()
    await expect(page.getByRole('menuitem')).toHaveCount(4)
    await page.keyboard.press('Escape')
    const info = dialog.getByRole('tab', { name: '调用信息' })
    await info.click()
    await expect(dialog).toContainText(traceId)
    await info.press('ArrowRight')
    await expect(dialog.getByRole('tab', { name: '关联调用' })).toBeFocused()
    await expect(info).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    const list = dialog.getByRole('list', { name: /关联调用/ })
    await expect(dialog).toContainText('可见调用 · 12')
    await expect(list.getByRole('listitem')).toHaveCount(10)
    await expect(list).toContainText('已核验下游 · 同一追踪')
    await expect(list.getByText('同一追踪', { exact: true }).first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('trace.png'), animations: 'disabled' })
    await dialog.getByRole('button', { name: '下一页' }).click()
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await list.getByRole('button', { name: /已核验下游/ }).click()
    await expect(dialog).toContainText('补查甲答复')
    await dialog.getByRole('button', { name: '返回原调用' }).click()
    await expect(dialog).toContainText('先查甲答复')
    // 从甲的已核验子调用，经共享追踪打开乙。自动切换到空间视图，保留两份独立的个人历史。
    await dialog.getByRole('tab', { name: '关联调用' }).click()
    await list
      .getByRole('button', { name: /同一追踪.*测试成员 → 论文研读助手/ })
      .filter({ hasNotText: '已核验上游' })
      .click()
    await expect(dialog).toContainText('课题乙答复')
    await click('回放至结果')
    await expect(page.getByRole('button', { name: '整个空间' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(feed.locator('article[aria-current="step"]')).toContainText('课题乙答复')
    await expect(feed).not.toContainText('课题甲答复')
    await click('调用记录')
    await page.getByRole('searchbox', { name: /Trace ID/ }).fill(traceId)
    await expect(page.getByText('共 11 条')).toBeVisible()
  } finally {
    gate.resolve()
    if (api) await page.request.delete(api, { headers: web, data: { name } })
    server.close()
    server.closeAllConnections()
  }
})

test('调用拓扑按归属关联消息、合并流式产物并独立校验成员权限', async ({ page, browser }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(80000)
  const waiting = { id: randomUUID(), contextId: randomUUID() }
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(card(req.url!))
    }
    let body = ''
    for await (const part of req.setEncoding('utf8')) body += part
    const { id, params, method } = JSON.parse(body)
    if (method === 'CancelTask' && params.id === waiting.id) {
      res.setHeader('Content-Type', 'application/json')
      const result = { ...waiting, status: { state: 'TASK_STATE_CANCELED' } }
      return res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    }
    if (!params.message) return res.writeHead(400).end()
    const text = params.message.parts[0].text
    if (text.includes('表 2')) return res.writeHead(504).end()
    const ids = { taskId: randomUUID(), contextId: params.message.contextId || randomUUID() }
    res.setHeader('Content-Type', 'text/event-stream')
    const send = (result: object) =>
      res.write('data: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n')
    if (text.includes('另一篇')) {
      send({ task: { ...waiting, status: { state: 'TASK_STATE_INPUT_REQUIRED' } } })
      return res.end()
    }
    send({
      task: { id: ids.taskId, contextId: ids.contextId, status: { state: 'TASK_STATE_WORKING' } },
    })
    const answer = text.includes('检索')
      ? '共检索到 12 篇相关文献，已按发表时间排序。'
      : text.includes('评审')
        ? '建议补充基线对照，并说明数据集的筛选标准。'
        : '论文提出了分层协作方法，并通过消融实验验证了各模块的贡献。'
    for (const [i, value] of [answer.slice(0, 5), answer.slice(5)].entries()) {
      send({
        artifactUpdate: {
          ...ids,
          append: !!i,
          lastChunk: !!i,
          artifact: { artifactId: 'answer', parts: [{ text: value }] },
        },
      })
    }
    send({ statusUpdate: { ...ids, status: { state: 'TASK_STATE_COMPLETED' } } })
    res.end()
  }).listen(5201, '127.0.0.1')
  await once(server, 'listening')
  const guest = await browser.newPage()
  const headers = { 'X-Shunhua': 'web' }
  const post = async (url: string, data?: object) => {
    const response = await page.request.post(url, { headers, data })
    expect(response.ok(), url + ' ' + response.status()).toBeTruthy()
    return response.json().catch(() => null)
  }
  let api = ''
  try {
    await register(page, {
      name: '张三',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const { id: space } = await post('/api/spaces', { name: '科研协作组' })
    api = '/api/spaces/' + space
    const registry = api + '/registry'
    const ids: string[] = []
    for (const name of Object.keys(agents))
      ids.push((await post(registry, { cardUrl: origin + '/' + name })).id)
    const client = registry + '/' + ids[0]
    await post(client + '/client')
    await post(client + '/key')
    const { key } = await post(client + '/key/reveal')
    const send = async (i: number, text: string, contextId?: string) => {
      const agent = i !== 0
      const path = agent
        ? '/spaces/' + space + '/agents/' + ids[i] + '/'
        : api + '/agents/' + ids[i] + '/playground'
      const res = await page.request.post(path, {
        headers: {
          ...headers,
          'A2A-Version': '1.0',
          ...(agent && { Authorization: 'Bearer ' + key }),
        },
        data: {
          jsonrpc: '2.0',
          id: randomUUID(),
          method: 'SendStreamingMessage',
          params: {
            message: {
              messageId: randomUUID(),
              role: 'ROLE_USER',
              parts: [{ text }],
              contextId,
            },
          },
        },
      })
      expect(res.ok()).toBeTruthy()
    }
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.setViewportSize({ width: 1600, height: 1080 })
    await page.goto('/workspace')
    await click('调用拓扑')
    await click('时间快捷选择')
    await click('从现在开始观测')
    await expect(page.getByText('0 次调用')).toBeVisible()
    const capture = async (name: string) => {
      await page.mouse.move(60, 350)
      if (name !== 'empty') {
        await expect(page.locator('article time').last()).toBeVisible()
        await expect(page.locator('article').filter({ hasText: '正在读取' })).toHaveCount(0)
      }
      await page.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' })
    }
    await capture('empty')
    await page.getByRole('tab', { name: '通信记录' }).click()
    const panel = page.getByRole('complementary', { name: '通信记录' })
    const count = (n: number) => expect(panel.locator('h2 + span')).toHaveText(String(n))
    await send(0, '帮我分析这篇论文的主要贡献。')
    await count(2)
    await expect(panel).toContainText('消融实验')
    const scene = page.locator('.react-flow__viewport')
    const root = page.locator('.react-flow__node').filter({ hasText: '论文研读助手' })
    await expect(root).toBeInViewport()
    const initial = await scene.evaluate((el) => el.style.transform)
    const pinned = await root.elementHandle()
    const before = await root.getAttribute('style')
    await click('新建会话')
    await expect(page.getByLabel('消息', { exact: true })).toBeVisible()
    await page.getByRole('tab', { name: '通信记录' }).click()
    await page.locator('.react-flow__pane').click({ position: { x: 12, y: 120 } })
    await send(1, '请检索与多智能体协作相关的最新研究。')
    await send(2, '请分析表 2 中各组实验结果。')
    await send(3, '请评审实验方案，并指出潜在的偏差。')
    await count(8)
    await expect(panel).toContainText('基线对照')
    await expect(page.locator('.react-flow__node')).toHaveCount(5)
    expect(await pinned!.evaluate((el) => el.isConnected)).toBe(true)
    expect(await root.getAttribute('style')).toBe(before)
    expect(await scene.evaluate((el) => el.style.transform)).toBe(initial)
    const moving = page.locator('.react-flow__node').filter({ hasText: '同行评审助手' })
    const oldPosition = await moving.evaluate((el) => el.style.transform)
    const start = (await moving.locator('.hive-avatar').boundingBox())!
    const area = (await page.locator('.react-flow__pane').boundingBox())!
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(area.x + area.width * 0.78, area.y + area.height * 0.25, { steps: 12 })
    await page.mouse.up()
    await page.mouse.move(28, 34)
    await expect
      .poll(async () => {
        const end = (await moving.locator('.hive-avatar').boundingBox())!
        const offset = Math.hypot(
          end.x + end.width / 2 - area.x - area.width * 0.78,
          end.y + end.height / 2 - area.y - area.height * 0.25,
        )
        return offset > 3 && offset < 120
      })
      .toBe(true)
    expect(await moving.evaluate((el) => el.style.transform)).not.toBe(oldPosition)
    expect(await root.getAttribute('style')).toBe(before)
    expect(await scene.evaluate((el) => el.style.transform)).toBe(initial)
    await expect(page.getByText('1 次异常', { exact: true })).toBeVisible()
    const edge = page.getByRole('button', { name: /论文研读助手 → 文献检索助手/ })
    await edge.click()
    await count(2)
    await expect(panel).toContainText('共检索到 12 篇')
    await page.locator('.react-flow__pane').click({ position: { x: 12, y: 120 } })
    await count(8)
    // 记录视角前让适应视图直接完成，避免将过渡动画中的一帧当作基准。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByTitle('适应视图', { exact: true }).first().click()
    await expect(panel).toContainText('基线对照')
    await expect(panel).not.toContainText('正在读取')
    await capture('calls')
    const viewportBeforePlay = await scene.evaluate((el) => el.style.transform)
    const control = page.getByRole('group', { name: '历史回放' })
    await expect(control).toContainText('17 个事件')
    await click('下一事件')
    const active = panel.locator('article[aria-current="step"]')
    await expect(active).toContainText('帮我分析')
    await expect(page.locator('.react-flow__edge.selected')).toHaveCount(1)
    await expect(page.getByText('0 次异常', { exact: true })).toBeVisible()
    await click('下一事件')
    await expect(active).toContainText('处理中')
    await expect(active).not.toContainText('消融实验')
    await click('上一事件')
    await expect(active).toContainText('帮我分析')
    const speed = page.getByRole('combobox', { name: '播放倍速' })
    await speed.click()
    await page.getByRole('option', { name: '0.5×', exact: true }).click()
    await expect(speed).toHaveText('0.5×')
    await click('播放')
    await click('暂停')
    const slider = page.getByRole('slider', { name: '播放时刻' })
    const when = await slider.inputValue()
    await page.waitForTimeout(180)
    expect(await slider.inputValue()).toBe(when)
    await click('回到实时')
    await count(8)
    expect(await scene.evaluate((el) => el.style.transform)).toBe(viewportBeforePlay)
    await speed.click()
    await page.getByRole('option', { name: '16×', exact: true }).click()
    const painted = await control.evaluateHandle((group) => {
      const steps: number[] = []
      function observe() {
        const step = Number(group.querySelector('time + span')?.textContent?.split(' / ')[0])
        if (step && step !== steps.at(-1)) steps.push(step)
        if (step !== 17 && group.isConnected) requestAnimationFrame(observe)
      }
      requestAnimationFrame(observe)
      return steps
    })
    await click('播放')
    await expect
      .poll(() => painted.jsonValue())
      .toEqual(Array.from({ length: 17 }, (_, i) => i + 1))
    await painted.dispose()
    await expect(active).toHaveCount(1)
    await click('回到实时')
    await count(8)
    const grip = page.getByRole('separator', { name: '调整时间图高度' })
    const chart = page.getByLabel('调用密度', { exact: true })
    const shortcuts = page.getByRole('button', { name: '时间快捷选择' })
    const stats = page.getByLabel('选区统计')
    const interval = page.getByLabel('统计间隔')
    const rose = chart.locator('rect.fill-rose-500')
    await expect(rose).toHaveCount(1)
    await expect(chart.locator('rect.fill-teal-600').first()).toBeVisible()
    await click('时间快捷选择')
    const calendar = page.getByRole('grid', { name: '日历热力图' })
    await expect(calendar.getByRole('button', { name: / · 4 次调用$/ })).toBeVisible()
    await capture('calendar')
    await page.keyboard.press('Escape')
    const rect = (await chart.boundingBox())!
    const moveTo = (ratio: number, steps = 1) =>
      page.mouse.move(rect.x + rect.width * ratio, rect.y + rect.height / 2, { steps })
    await moveTo(0)
    await page.mouse.down()
    await moveTo(1.01, 8)
    await expect(stats).toContainText('调用 4')
    await expect(stats).toContainText('异常 1')
    await expect(stats).toContainText('智能体 4')
    await page.mouse.up()
    await count(8)
    const selected = await shortcuts.getAttribute('title')
    const viewStart = () => slider.getAttribute('min').then(Number)
    const duration = async () => Number(await slider.getAttribute('max')) - (await viewStart())
    const span = await duration()
    await capture('selection')
    await moveTo(0.5)
    await page.mouse.click(rect.x + rect.width * 0.5, rect.y + rect.height * 0.5)
    await expect(page.getByRole('button', { name: '退出回放' })).toBeVisible()
    const seekTime = Number(await slider.inputValue())
    expect(Math.abs(seekTime - (await viewStart()) - span / 2)).toBeLessThan(span * 0.01)
    await moveTo(0.5)
    await page.mouse.wheel(0, -420)
    await expect.poll(duration).toBeLessThan(span * 0.5)
    const zoomStart = await viewStart()
    await page.mouse.wheel(-130, 0)
    await expect.poll(viewStart).toBeLessThan(zoomStart)
    await expect(interval).toContainText('毫秒')
    await expect(shortcuts).toHaveAttribute('title', selected!)
    expect(Number(await slider.inputValue())).toBe(seekTime)
    await click('退出回放')
    await count(8)
    await click('聚焦选区')
    await expect.poll(duration).toBe(span)
    await click('清除时间选择')
    await speed.click()
    await page.getByRole('option', { name: '0.5×', exact: true }).click()
    const bar = (await rose.boundingBox())!
    await page.mouse.dblclick(bar.x + bar.width / 2, rect.y + rect.height / 2)
    await expect(stats).toContainText('异常 1')
    await expect(page.getByRole('button', { name: '暂停' })).toBeVisible()
    await click('暂停')
    await capture('segment')
    await click('回到实时')
    await count(8)
    const originalHeight = (await chart.boundingBox())!.height
    const handle = (await grip.boundingBox())!
    await page.mouse.move(handle.x + 15, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(handle.x + 15, handle.y - 40, { steps: 4 })
    await page.mouse.up()
    await expect
      .poll(async () => (await chart.boundingBox())!.height)
      .toBeGreaterThan(originalHeight + 25)
    const divider = page.getByRole('separator', { name: '调整交互面板大小' })
    const box = (await divider.boundingBox())!
    const width = (await panel.boundingBox())!.width
    await page.mouse.move(box.x, box.y + 100)
    await page.mouse.down()
    await page.mouse.move(box.x - 60, box.y + 100, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(width + 40)
    await click('异常')
    await count(1)
    await expect(panel).toContainText('超时')
    await click('清除筛选')
    await edge.click()
    await count(2)
    const tag = (name: string) => panel.getByRole('button', { name, exact: true }).first()
    const context = await tag('Context 02').getAttribute('title')
    expect(context).toBeTruthy()
    await Promise.all([
      send(1, '检索英文文献。', context!),
      send(1, '检索中文文献。', context!),
      send(1, '另行检索综述。'),
    ])
    await count(8)
    await panel.getByTitle(context!, { exact: true }).last().click()
    await count(6)
    await expect(panel).toContainText('检索中文文献')
    await expect(panel).not.toContainText('另行检索综述')
    await capture('context')
    await tag('Task 02').click()
    await count(2)
    await expect(panel).toContainText('共检索到 12 篇')
    await click('清除筛选')
    await count(14)
    await panel.locator('article').last().hover()
    await expect(page.locator('.react-flow__edge.selected')).toHaveCount(1)
    const list = panel.locator('[data-virtuoso-scroller]')
    await list.evaluate((el) => (el.scrollTop = 0))
    await expect(panel).toContainText('帮我分析')
    await send(0, '分析另一篇论文。')
    await count(16)
    await click('有新消息')
    await expect(panel).toContainText('分析另一篇')
    const mode = page.getByRole('combobox', { name: '拓扑视图' })
    await expect(mode).toHaveText('业务视图')
    const operate = (method: string) =>
      page.request.post(api + '/agents/' + ids[0] + '/playground', {
        headers: { ...headers, 'A2A-Version': '1.0' },
        data: { jsonrpc: '2.0', id: randomUUID(), method, params: { id: waiting.id } },
      })
    await operate('GetTask')
    await expect(panel.getByText('查询异常')).toBeVisible()
    await operate('CancelTask')
    await expect(panel.getByText('任务更新 · 已取消')).toBeVisible()
    await expect(panel).not.toContainText('等待补充输入')
    await panel.getByText('任务更新 · 已取消').click()
    await expect(page.getByRole('dialog')).toContainText('CancelTask')
    await page.getByRole('tab', { name: '关联调用' }).click()
    const relations = page.getByRole('list', { name: /关联调用/ })
    await expect(relations.getByRole('button', { name: /同一任务/ })).toHaveCount(2)
    await expect(relations).toContainText('GetTask')
    await expect(relations).not.toContainText('同一追踪')
    await page.screenshot({ path: test.info().outputPath('task.png'), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await count(16)
    await expect(panel).not.toContainText('CancelTask')
    await expect(page.getByText('8 次调用', { exact: true })).toBeVisible()
    const viewport = page.locator('.react-flow__viewport')
    const position = await viewport.evaluate((el) => el.style.transform)
    await mode.click()
    await page.getByRole('option', { name: '协议视图' }).click()
    await count(20)
    await expect(panel).toContainText('CancelTask')
    await expect(page.getByText('10 次调用', { exact: true })).toBeVisible()
    await mode.click()
    await page.getByRole('option', { name: '业务视图' }).click()
    await count(16)
    await expect(panel.getByText('任务更新 · 已取消')).toBeVisible()
    expect(await viewport.evaluate((el) => el.style.transform)).toBe(position)
    const { items } = await (await page.request.get(api + '/invocations')).json()
    const detail = api + '/invocations/' + items[0].id
    const email = randomUUID() + '@example.test'
    await register(guest, { name: '观察员', email, password: randomUUID() })
    expect((await guest.request.get(detail)).status()).toBe(403)
    await post(api + '/invitations', { email })
    const invitation = (await (await guest.request.get('/api/me')).json()).invitations[0]
    await guest.request.post(api + '/invitations/' + invitation.id + '/accept', { headers })
    // 空间观测权限只允许核对通信，不能借此枚举或修改其他成员的个人会话。
    const history = api + '/conversations'
    const mine = (await (await page.request.get(history)).json()).items
    expect(mine).toHaveLength(2)
    const activity =
      api +
      '/canvas/activity?' +
      new URLSearchParams({
        from: new Date(Date.now() - 3600_000).toISOString(),
        to: new Date().toISOString(),
        conversationId: mine[0].id,
        business: '1',
      })
    expect((await (await page.request.get(activity)).json()).length).toBeGreaterThan(0)
    expect(await (await guest.request.get(activity)).json()).toEqual([])
    expect(await (await guest.request.get(activity + '&timeZone=UTC')).json()).toEqual([])
    expect((await (await guest.request.get(history)).json()).items).toEqual([])
    expect((await guest.request.delete(history + '/' + mine[0].id, { headers })).status()).toBe(404)
    for (const data of [{ archived: true }, { title: '他人不可修改' }]) {
      const response = await guest.request.patch(history + '/' + mine[0].id, { headers, data })
      expect(response.status()).toBe(404)
    }
    await guest.goto('/workspace')
    await guest.getByRole('button', { name: '调用拓扑' }).click()
    await guest.getByRole('tab', { name: '通信记录' }).click()
    await expect(guest.getByText('分析另一篇论文。')).toBeVisible()
    await capture('live')
    const savedHeight = await grip.getAttribute('aria-valuenow')
    await click('折叠调用分布')
    await page.reload()
    await click('调用拓扑')
    await click('展开调用分布')
    await expect(grip).toHaveAttribute('aria-valuenow', savedHeight!)
    await guest.setViewportSize({ width: 390, height: 844 })
    await guest.reload()
    await guest.getByRole('button', { name: '调用拓扑' }).click()
    await guest.getByRole('tab', { name: '通信记录' }).click()
    await expect(guest.getByText('分析另一篇论文。')).toBeVisible()
    await expect(guest.getByText('任务更新 · 已取消')).toBeVisible()
    await expect(guest.locator('.react-flow__node')).toHaveCount(5)
    for (const node of await guest.locator('.react-flow__node').all())
      await expect(node).toBeInViewport({ ratio: 0.99 })
    await guest.screenshot({ path: test.info().outputPath('mobile.png') })
    const member = (await (await guest.request.get('/api/me')).json()).user
    expect(
      (await page.request.delete(api + '/members/' + member.id, { headers })).ok(),
    ).toBeTruthy()
    await expect(guest.getByText('分析另一篇论文。')).toHaveCount(0)
    expect((await guest.request.get(history)).status()).toBe(403)
    expect((await guest.request.get(activity)).status()).toBe(403)
    expect((await guest.request.get(detail)).status()).toBe(403)
    expect(
      (await guest.request.get(api + '/canvas?from=' + new Date(0).toISOString())).status(),
    ).toBe(403)
  } finally {
    await guest.close()
    if (api) await page.request.delete(api, { headers, data: { name: '科研协作组' } })
    server.close()
  }
})

test('在拓扑中并行处理两个服务的个人会话，按会话观察、续答和归档', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '仅本地测试 API 放行受控服务')
  test.setTimeout(60000)
  const reading = '研读论文摘要'
  const searching = '检索最新文献'
  const supplement = '只关注主要结论'
  const first = { taskId: randomUUID(), contextId: randomUUID() }
  // 不同目标可复用相同协议上下文，不能据此合并个人会话。
  const second = { taskId: randomUUID(), contextId: first.contextId }
  const firstFrame = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const received: { text: string; taskId?: string; contextId?: string }[] = []
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(card(req.url!))
    }
    let body = ''
    for await (const part of req.setEncoding('utf8')) body += part
    const { id, params, method } = JSON.parse(body)
    if (method !== 'SendStreamingMessage') return res.writeHead(400).end()
    const { taskId, contextId, parts } = params.message
    const text = parts[0].text
    received.push({ text, taskId, contextId })
    const ids = text === searching ? second : first
    if (text === reading) await firstFrame.promise
    res.setHeader('Content-Type', 'text/event-stream')
    const send = (result: object) =>
      res.write('data: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n')
    send({
      task: { id: ids.taskId, contextId: ids.contextId, status: { state: 'TASK_STATE_WORKING' } },
    })
    if (text !== supplement) await resume.promise
    const state = text === reading ? 'TASK_STATE_INPUT_REQUIRED' : 'TASK_STATE_COMPLETED'
    if (text !== reading) {
      const reply = text === searching ? '共找到三篇文献' : '主要结论已提取'
      send({
        artifactUpdate: {
          ...ids,
          artifact: { artifactId: 'result', parts: [{ text: reply }] },
          lastChunk: true,
        },
      })
    }
    send({ statusUpdate: { ...ids, status: { state } } })
    res.end()
  }).listen(5201, '127.0.0.1')
  await once(server, 'listening')
  const headers = { 'X-Shunhua': 'web' }
  const name = '会话验收'
  let api = ''
  try {
    await register(page, {
      name: '测试成员',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    })
    const created = await page.request.post('/api/spaces', { headers, data: { name } })
    api = '/api/spaces/' + (await created.json()).id
    for (const agent of ['reader', 'search']) {
      const result = await page.request.post(api + '/registry', {
        headers,
        data: { cardUrl: origin + '/' + agent },
      })
      expect(result.ok()).toBe(true)
    }
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.goto('/workspace')
    const click = (label: string) => page.getByRole('button', { name: label, exact: true }).click()
    const nav = page.getByRole('navigation', { name: '历史会话' })
    const entry = (title: string) => nav.getByRole('button').filter({ hasText: title })
    const log = page.getByRole('log', { name: '对话记录' })
    const submit = async (text: string) => {
      await page.getByLabel('消息', { exact: true }).fill(text)
      await click('继续任务')
    }
    const list = async (query = '') =>
      (await (await page.request.get(api + '/conversations' + query)).json()).items
    const start = async (agent: string, text: string, previous: number) => {
      const message = page.getByLabel('消息', { exact: true })
      await expect(message).toHaveValue('')
      await message.fill(text)
      if (!previous) {
        await click('历史会话')
        await expect(nav).toBeVisible()
        await page.getByRole('tab', { name: '对话' }).click()
        await expect(message).toHaveValue(text)
      }
      await click('选择智能体')
      const options = page.getByRole('dialog', { name: '选择智能体' }).getByRole('option')
      if (!previous) {
        await expect(options).toHaveCount(2)
        await page.screenshot({
          path: test.info().outputPath('picker.png'),
          animations: 'disabled',
        })
      }
      await page.getByPlaceholder('搜索智能体').fill(agent.slice(0, 2))
      const option = options.filter({ hasText: agent })
      await expect(option).toContainText(/正常|未检测|异常|不可用/)
      await option.click()
      await expect(page.getByRole('button', { name: '选择智能体' })).toContainText(agent)
      await expect(message).toHaveValue(text)
      expect(await list()).toHaveLength(previous)
      await click('发送')
      await expect(page.getByRole('button', { name: '当前会话' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await expect(page.locator('.react-flow__edge')).toHaveCount(1)
      firstFrame.resolve()
      await expect(log).toContainText('任务 · 处理中')
      await click('历史会话')
      await expect(entry(text)).toContainText(agent)
    }
    await click('调用拓扑')
    await expect(nav).toBeHidden()
    await click('展开空间侧栏')
    await expect(page.getByRole('heading', { name: '我的空间' })).toBeVisible()
    await click('空间设置')
    await click('收起空间侧栏')
    await click('调用记录')
    await expect(page.getByRole('heading', { name: '我的空间' })).toBeHidden()
    await page.reload()
    await click('展开空间侧栏')
    await click('调用拓扑')
    await click('收起空间侧栏')
    await click('时间快捷选择')
    await click('上个月')
    await page.getByRole('grid', { name: '日历热力图' }).getByRole('button').first().click()
    await expect(page.getByText('历史范围')).toBeVisible()
    await start(agents.reader, reading, 0)
    await expect(page.getByRole('button', { name: '时间快捷选择' })).toHaveAttribute(
      'title',
      /至今/,
    )
    await click('新建会话')
    await start(agents.search, searching, 1)
    const concurrent = await list()
    expect(
      (await page.request.delete(api + '/conversations/' + concurrent[0].id, { headers })).status(),
    ).toBe(409)
    await click('整个空间')
    await page.screenshot({ path: test.info().outputPath('history.png'), animations: 'disabled' })
    expect(concurrent).toHaveLength(2)
    expect(concurrent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: searching, execution: 'running' }),
        expect.objectContaining({ title: reading, execution: 'running' }),
      ]),
    )
    await expect(page.locator('.react-flow__edge')).toHaveCount(2)
    await click('缩小')
    const viewport = () =>
      page.locator('.react-flow__viewport').evaluate((el) => el.style.transform)
    const position = await viewport()
    await entry(reading).click()
    await expect(log).toContainText(reading)
    await expect(log).not.toContainText(searching)
    await expect(log).toContainText('任务 · 处理中')
    expect(await viewport()).toBe(position)
    const beforeReplies = await page.evaluate(() =>
      new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, -1),
    )
    resume.resolve()
    await expect(log).toContainText('任务 · 等待补充输入')
    await click('历史会话')
    await entry(searching).click()
    await expect(log).toContainText('共找到三篇文献')
    await click('历史会话')
    await entry(reading).click()
    await expect(log).toContainText('任务 · 等待补充输入')
    await submit(supplement)
    await expect(log).toContainText('主要结论已提取')
    expect(received).toEqual([
      { text: reading },
      { text: searching },
      { text: supplement, ...first },
    ])
    expect(await viewport()).toBe(position)
    await page.getByRole('button', { name: /→ 论文研读助手/ }).click()
    const feed = page.getByRole('complementary', { name: '通信记录' })
    await expect(feed).toContainText(supplement)
    await expect(feed).not.toContainText(searching)
    expect(await viewport()).toBe(position)
    await click('当前会话')
    await expect(page.getByText('2 次调用', { exact: true })).toBeVisible()
    await expect(page.locator('.react-flow__edge')).toHaveCount(1)
    await expect(feed).toContainText(reading)
    await expect(feed).not.toContainText(searching)
    await click('整个空间')
    await expect(page.getByText('3 次调用', { exact: true })).toBeVisible()
    await expect(feed).toContainText(searching)
    await page.getByRole('tab', { name: '对话' }).click()
    await expect(log).toContainText('主要结论已提取')
    await click('历史会话')
    const manage = async (title: string, action: string) => {
      await click('管理会话 ' + title)
      await page.getByRole('menuitem', { name: action, exact: true }).click()
    }
    const updated = '已确认的摘要'
    await manage(reading, '重命名')
    await nav.getByLabel('会话标题').fill(updated)
    await click('保存')
    await expect(entry(updated)).toBeVisible()
    const search = nav.getByLabel('搜索会话')
    await search.fill('研读助手')
    await expect(entry(updated)).toBeVisible()
    await expect(entry(searching)).toHaveCount(0)
    await search.clear()
    await expect(entry(searching)).toBeVisible()
    await manage(updated, '归档')
    await expect(entry(updated)).toHaveCount(0)
    expect(await list('?archived=true&q=' + encodeURIComponent('摘要'))).toEqual([
      expect.objectContaining({ title: updated }),
    ])
    await click('已归档')
    await manage(updated, '恢复会话')
    await expect(entry(updated)).toHaveCount(0)
    await click('最近会话')
    await expect(entry(updated)).toBeVisible()
    await click('历史会话')
    await expect(nav).toBeHidden()
    await click('收起面板')
    await click('展开面板')
    await expect(log).toContainText('主要结论已提取')
    await page.screenshot({ path: test.info().outputPath('chat.png') })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('separator', { name: '调整交互面板大小' })).toHaveAttribute(
      'aria-orientation',
      'horizontal',
    )
    await click('历史会话')
    await entry(searching).click()
    await expect(nav).toBeHidden()
    await expect(log).toContainText('共找到三篇文献')
    await click('当前会话')
    await page.getByRole('tab', { name: '通信记录' }).click()
    await expect(feed).toContainText(searching)
    await expect(feed).not.toContainText(supplement)
    await expect(page.locator('.react-flow__edge')).toHaveCount(1)
    for (const node of await page.locator('.react-flow__node').all())
      await expect(node).toBeInViewport({ ratio: 0.99 })
    await expect(feed.getByText(searching, { exact: true })).toBeInViewport()
    await expect(feed.getByText('共找到三篇文献', { exact: true })).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await page.screenshot({
      path: test.info().outputPath('mobile-session.png'),
      animations: 'disabled',
    })
    // 观察起点在发送与最终回复之间，分布、画布、记录均按请求开始时刻计算。
    await click('时间快捷选择')
    await click('精确时间')
    await page.getByLabel('开始时间').fill(beforeReplies)
    await click('定位')
    await expect(page.getByText('0 次调用', { exact: true })).toBeVisible()
    await expect(page.getByLabel('调用密度').locator('rect')).toHaveCount(0)
    await expect(feed.locator('h2 + span')).toHaveText('0')
    await expect(feed).not.toContainText(searching)
    await click('时间快捷选择')
    await click('近 1 小时')
    await expect(feed).toContainText(searching)
    await click('历史会话')
    await manage(searching, '删除')
    await click('确认删除')
    await expect(page.getByRole('button', { name: '选择智能体' })).toBeVisible()
    await expect(page.getByText('3 次调用', { exact: true })).toBeVisible()
    expect(await list()).toEqual([expect.objectContaining({ title: updated })])
    expect(received).toHaveLength(3)
  } finally {
    firstFrame.resolve()
    resume.resolve()
    if (api) await page.request.delete(api, { headers, data: { name } })
    server.close()
    server.closeAllConnections()
  }
})
