import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { promisify } from 'node:util'
import { nodeSend } from '../../apps/web/src/features/gateway-commands.js'
import { register } from './signup.js'

const headers = { 'X-Shunhua': 'web' }
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const card = (port: number) => 'http://127.0.0.1:' + port + '/.well-known/agent-card.json'
const example = '核对订单；联系仓库；核对订单'

test('两位成员按技能互相试用并用代码发起委托，第三位成员只读核对结果', async ({
  page,
  browser,
  baseURL,
}) => {
  test.skip(!!process.env.WEB_URL, '本地测试 API 专用的两个独立服务')
  test.setTimeout(90000)
  const colleague = await browser.newPage()
  const reviewer = await browser.newPage()
  for (const p of [page, colleague, reviewer]) p.setDefaultTimeout(12_000)
  const services: ChildProcess[] = []
  let createdPath: string | undefined
  const file = test.info().outputPath('agent.mjs')
  const capture = (p: Page, name: string) =>
    p.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' })
  async function start(port: number, env: Record<string, string> = {}) {
    const child = spawn(process.execPath, [file], {
      env: { SHU_PORT: String(port), ...env },
      windowsHide: true,
    })
    services.push(child)
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) })
    expect((await fetch(card(port))).ok).toBe(true)
  }
  try {
    const email = randomUUID() + '@example.test'
    const auditor = randomUUID() + '@example.test'
    for (const [p, name, login] of [
      [page, '林溪', randomUUID() + '@example.test'],
      [colleague, '沈宁', email],
      [reviewer, '纪研', auditor],
    ] as const) {
      await p.setViewportSize({ width: 1440, height: 900 })
      const response = await register(p, {
        email: login,
        name,
        password: randomUUID(),
      })
      expect(response.ok()).toBe(true)
    }
    const created = await page.request.post('/api/spaces', {
      headers,
      data: { name: '运营协作组' },
    })
    const space = '/spaces/' + (await created.json()).id
    const path = '/api' + space
    createdPath = path
    await page.goto('/')
    await expect(page.getByRole('link', { name: '打开工作空间' })).toBeVisible()
    await capture(page, 'home')
    await page.goto('/workspace')
    await click(page, '接入智能体')
    await click(page, '已支持 A2A')
    await page.getByRole('radio', { name: /Connector/ }).check()
    await expect(page.getByRole('dialog')).toContainText('shunhua connect http://127.0.0.1:4400')
    await expect(page.getByRole('link', { name: '安装与接入说明' })).toHaveAttribute(
      'href',
      '/docs/guides/connector/',
    )
    await capture(page, 'starter-connector')
    await click(page, '完成并刷新')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /开发或适配 A2A/ })).toBeVisible()
    expect(await (await page.request.get(path + '/agents')).json()).toEqual([])
    await click(page, '接入智能体')
    await click(page, '已支持 A2A')
    await click(page, '填入私有部署示例')
    await expect(
      page.getByRole('dialog').getByLabel('Agent Card URL', { exact: true }),
    ).toHaveValue('http://starter:4400/.well-known/agent-card.json')
    await click(page, '取消')
    await click(page, '接入智能体')
    await click(page, '已支持 A2A')
    const address = page.getByRole('dialog').getByLabel('Agent Card URL', { exact: true })
    await address.fill('https://old.example.test/card')
    await click(page, '返回')
    await click(page, '尚未支持 A2A')
    await page.locator('summary').filter({ hasText: 'Node.js' }).click()
    await capture(page, 'starter')
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: '下载模板', exact: true }).click()
    await (await download).saveAs(file)
    // 只运行与本地已审查模板逐字相同的代码。
    expect(await readFile(file, 'utf8')).toBe(
      await readFile('apps/web/public/starter/agent.mjs', 'utf8'),
    )
    await start(5212)
    await click(page, '填入本机示例地址')
    await expect(address).toHaveValue(card(4400))
    await address.fill(card(5212))
    await click(page, '读取卡片')
    await click(page, '接入 Server')
    await expect(page.getByRole('article')).toContainText('待办清单助手')
    const [target] = await (await page.request.get(path + '/agents')).json()
    expect((await colleague.request.get(path + '/agents/' + target.id)).status()).toBe(403)
    await click(page, '空间设置')
    await click(page, '邀请成员')
    await page.getByLabel('成员邮箱').fill(email)
    await click(page, '发送邀请')
    await expect(page.getByText('等待加入')).toBeVisible()
    await colleague.goto('/workspace')
    await click(colleague, '接受邀请')
    await click(colleague, '确认加入')
    await click(colleague, '智能体')
    // 搜索请求尚在路上时允许试用仍可见的服务，迟到的匹配结果不应丢失草稿。
    const release = Promise.withResolvers<void>()
    const filter = (url: URL) =>
      url.pathname === path + '/agents' && url.searchParams.get('q') === '整理待办'
    await expect(colleague.getByRole('article')).toHaveCount(1)
    await colleague.route(
      filter,
      async (route) => {
        await release.promise
        await route.continue()
      },
      { times: 1 },
    )
    const done = colleague.waitForResponse((r) => filter(new URL(r.url())))
    const box = colleague.getByLabel('消息', { exact: true })
    try {
      await colleague.getByRole('searchbox', { name: '搜索智能体' }).fill('整理待办')
      await click(colleague, '在线体验')
      await box.fill(example)
      await expect(colleague.locator('[aria-busy=true] > article')).toHaveCount(1)
    } finally {
      release.resolve()
    }
    expect((await done).ok()).toBe(true)
    await expect(colleague.locator('[aria-busy=false] > article')).toHaveCount(1)
    await expect(box).toHaveValue(example)
    await click(colleague, '发送')
    await expect(colleague.getByRole('log')).toContainText('待办清单（2 项）')
    await click(colleague, '关闭')
    const name = '订单协作助手'
    const registry = path + '/registry'
    const client = await colleague.request.post(registry, { headers, data: { name } })
    const lead = (await client.json()).id
    const agent = registry + '/' + lead
    expect((await colleague.request.post(agent + '/key', { headers })).ok()).toBe(true)
    expect((await page.request.post(agent + '/key/reveal', { headers })).status()).toBe(403)
    const secret = await colleague.request.post(agent + '/key/reveal', { headers })
    const key = (await secret.json()).key
    const token = randomBytes(32).toString('hex')
    await start(5213, {
      SHU_NAME: name,
      SHU_ENDPOINT: baseURL + space + '/agents/' + target.id + '/',
      SHU_KEY: key,
      SHU_INBOUND_TOKEN: token,
    })
    const url = 'http://127.0.0.1:5213/rpc'
    expect((await fetch(url, { method: 'POST' })).status).toBe(401)
    const publish = await colleague.request.put(agent + '/server', {
      headers,
      data: { cardUrl: card(5213), upstream: { mode: 'bearer', url, token } },
    })
    expect(publish.ok()).toBe(true)
    await colleague.reload()
    await click(colleague, '智能体')
    await expect(colleague.getByRole('article')).toHaveCount(2)
    await colleague.setViewportSize({ width: 1180, height: 800 })
    const heading = await colleague.getByRole('heading', { name: '运营协作组' }).boundingBox()
    const bottom = await colleague.getByRole('article').last().boundingBox()
    if (heading && bottom)
      await colleague.screenshot({
        path: test.info().outputPath('directory.png'),
        animations: 'disabled',
        clip: {
          x: heading.x - 24,
          y: heading.y - 26,
          width: 1180 - heading.x,
          height: bottom.y + bottom.height - heading.y + 52,
        },
      })
    await click(page, '智能体')
    const tile = page.getByRole('article').filter({ hasText: name })
    await expect(tile).toBeVisible()
    await capture(page, 'catalog')
    await page.getByRole('searchbox', { name: '搜索智能体' }).fill('委托下游')
    await page.getByRole('combobox', { name: '技能标签' }).click()
    await page.getByRole('option', { name: '协作', exact: true }).click()
    await expect(page.getByRole('article')).toHaveCount(1)
    await tile.getByRole('button', { name: '在线体验' }).click()
    await click(page, '委托：' + example)
    await expect(page.getByLabel('消息', { exact: true })).toHaveValue('委托：' + example)
    const accepted = page.waitForResponse(
      (r) => r.url().endsWith('/playground') && r.request().method() === 'POST',
    )
    await click(page, '发送')
    const id = (await accepted).headers()['x-shunhua-invocation-id']
    await expect(page.getByRole('log')).toContainText('待办清单（2 项）')
    await capture(page, 'trial')
    const draft = '仅在当前草稿中保留'
    await page.getByLabel('消息', { exact: true }).fill(draft)
    await click(page, '代码调用')
    const trial = page.getByRole('dialog')
    const radio = (name: string) => trial.getByRole('radio', { name, exact: true })
    await expect(radio('委托下游')).toBeChecked()
    await expect(trial.locator('blockquote')).toHaveText('委托：' + example)
    await radio('整理待办').check()
    await expect(trial.locator('blockquote')).toHaveText(example)
    await radio('委托下游').check()
    const command = nodeSend(
      { text: '委托：' + example, mediaType: 'text/plain' },
      baseURL + space + '/agents/' + lead + '/',
    )
    const snippet = trial.locator('pre').first()
    await expect(snippet).toHaveText(command)
    expect((await snippet.textContent()) === command).toBe(true)
    await expect(snippet).not.toContainText(encodeURIComponent(draft))
    await capture(page, 'reuse')
    await click(page, '返回对话')
    await expect(page.getByLabel('消息', { exact: true })).toHaveValue(draft)
    const get = async (id: string) => (await page.request.get(path + '/invocations/' + id)).json()
    const entry = await get(id)
    expect(entry.childInvocations).toHaveLength(1)
    const child = await get(entry.childInvocations[0].id)
    expect(child).toMatchObject({
      callerName: name,
      targetName: '待办清单助手',
      status: 'OK',
      parentInvocationId: id,
      traceId: entry.traceId,
      parentSpanId: entry.spanId,
    })
    expect(child.events[0].payload.params.message.parts[0].text).toBe(example)
    const trace = JSON.stringify([entry, child])
    expect(trace.includes(key) || trace.includes(token)).toBe(false)
    await trial.getByRole('button', { name: '调用详情' }).click()
    await click(page, '在调用拓扑中定位')
    await expect(page.getByRole('button', { name: '当前会话' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(page.locator('.react-flow__edge')).toHaveCount(2)
    const feed = page.getByRole('complementary', { name: '通信记录' })
    await expect(feed.locator('article')).toHaveCount(4)
    await expect(feed).toContainText('待办清单助手')
    await expect(feed).toContainText('核对订单')
    await expect(feed.locator('article').last()).toContainText('待办清单（2 项）')
    await page.mouse.move(5, 5)
    await expect(feed.locator('article').last()).toBeInViewport()
    await expect(feed.locator('article').last()).toBeVisible()
    await expect(page.getByText('2 次调用', { exact: true })).toBeVisible()
    await capture(page, 'topology')
    await click(page, '整个空间')
    await expect(page.locator('.react-flow__edge')).toHaveCount(3)
    await click(page, '调用记录')
    await page.locator('tbody tr').filter({ hasText: '林溪' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /下游调用/ }).click()
    await page.getByRole('menuitem', { name: /待办清单助手/ }).click()
    await expect(dialog.getByRole('button', { name: '上游调用' })).toBeVisible()
    await expect(dialog).toContainText('待办清单（2 项）')
    await capture(page, 'records')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    await click(page, '智能体')
    await expect(tile).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await capture(page, 'catalog-mobile')

    // 从拓扑返回目录后，按团队指南重新选择委托示例，核对将要执行的命令。
    await page.setViewportSize({ width: 1440, height: 900 })
    await tile.getByRole('button', { name: '在线体验' }).click()
    await click(page, '代码调用')
    await radio('委托下游').check()
    await expect(snippet).toHaveText(command)
    await page.keyboard.press('Escape')

    // 执行本地模板生成且与界面逐字核对过的固定命令。子进程仅持有个人密钥。
    expect((await page.request.post(path + '/me/key', { headers })).ok()).toBe(true)
    const personal = (await (await page.request.post(path + '/me/key/reveal', { headers })).json())
      .key
    const args = /^node --input-type=module -e "([^"]+)" -- '([^']+)' '([^']+)'$/.exec(command)
    if (!args) throw new Error('模板命令参数不完整')
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--input-type=module', '-e', args[1], '--', args[2], args[3]],
      { env: { SHU_KEY: personal }, windowsHide: true, timeout: 10000, encoding: 'utf8' },
    )
    expect(JSON.parse(stdout).result.message.parts[0].text).toBe(
      '待办清单（2 项）\n1. 核对订单\n2. 联系仓库',
    )
    const calls = await (await page.request.get(path + '/invocations?order=desc')).json()
    expect(calls.total).toBe(5)
    const [second, reuse] = calls.items
    expect(reuse).toMatchObject({ caller: entry.caller, targetId: lead, status: 'OK' })
    expect(reuse.traceId).not.toBe(entry.traceId)
    expect(second).toMatchObject({
      caller: 'agent:' + lead,
      targetId: target.id,
      parentInvocationId: reuse.id,
      traceId: reuse.traceId,
      parentSpanId: reuse.spanId,
      status: 'OK',
    })
    expect([personal, key, token, draft].some((s) => JSON.stringify(calls).includes(s))).toBe(false)
    await verifyObserver(page, reviewer, path, auditor, target.id, lead, reuse.traceId)
    await capture(reviewer, 'review')
    // 结果可见不会授予调用或管理权限。
    expect(
      (
        await reviewer.request.post(path + '/agents/' + lead + '/playground', {
          headers: { ...headers, 'A2A-Version': '1.0' },
          data: {
            jsonrpc: '2.0',
            id: 1,
            method: 'SendMessage',
            params: {
              message: {
                messageId: randomUUID(),
                role: 'ROLE_USER',
                parts: [{ text: example }],
              },
            },
          },
        })
      ).status(),
    ).toBe(403)
    expect((await reviewer.request.post(agent + '/key/reveal', { headers })).status()).toBe(403)
  } finally {
    for (const child of services) child.kill()
    await Promise.all([colleague.close(), reviewer.close()])
    if (createdPath) {
      const cleanup = await page.request.delete(createdPath, {
        headers,
        data: { name: '运营协作组' },
      })
      expect(cleanup.ok()).toBe(true)
    }
  }
})

async function verifyObserver(
  owner: Page,
  reviewer: Page,
  path: string,
  email: string,
  downstream: string,
  lead: string,
  traceId: string,
) {
  const { request } = reviewer
  expect((await request.get(path + '/invocations')).status()).toBe(403)
  const targets = [downstream, lead]
  // 先收紧两个目标的默认权限，确保新成员及其新建的 Client 在加入时只能发现服务。
  for (const target of targets) {
    const access = path + '/registry/' + target + '/access'
    const { revision, subjects } = await (await owner.request.get(access)).json()
    const members = subjects.filter(({ caller }: { caller: string }) => caller.startsWith('user:'))
    expect(members).toHaveLength(2)
    const rules = [{ caller: '*', discover: true, invoke: false, observe: false, readBody: false }]
    for (const { caller } of members)
      rules.push({ caller, discover: true, invoke: true, observe: true, readBody: true })
    if (target === downstream) rules.push({ ...rules[0], caller: 'agent:' + lead, invoke: true })
    expect((await owner.request.put(access, { headers, data: { revision, rules } })).ok()).toBe(
      true,
    )
  }
  const invitation = await owner.request.post(path + '/invitations', { headers, data: { email } })
  const accepted = await request.post(
    path + '/invitations/' + (await invitation.json()).id + '/accept',
    { headers },
  )
  expect(accepted.ok()).toBe(true)
  const caller = 'user:' + (await accepted.json()).userId
  const initial = await (await request.get(path + '/agents')).json()
  expect(initial.map((agent: { canInvoke: boolean }) => agent.canInvoke)).toEqual([false, false])
  expect((await (await request.get(path + '/invocations')).json()).total).toBe(0)
  for (const target of targets) {
    const access = path + '/registry/' + target + '/access'
    const { revision, rules } = await (await owner.request.get(access)).json()
    const update = await owner.request.put(access, {
      headers,
      data: {
        revision,
        rules: [...rules, { caller, discover: true, invoke: false, observe: true, readBody: true }],
      },
    })
    expect(update.ok()).toBe(true)
  }
  await reviewer.goto('/workspace')
  await click(reviewer, '智能体')
  await expect(reviewer.getByRole('button', { name: '仅可发现' })).toHaveCount(2)
  await expect(reviewer.getByRole('button', { name: '管理', exact: true })).toHaveCount(0)
  await click(reviewer, '调用记录')
  await reviewer.getByRole('searchbox', { name: /Trace ID/ }).fill(traceId)
  const rows = reviewer.locator('tbody tr')
  await expect(rows).toHaveCount(2)
  await rows.filter({ hasText: '林溪' }).getByText('SendMessage').click()
  const detail = reviewer.getByRole('dialog')
  await detail.getByRole('button', { name: /下游调用/ }).click()
  await reviewer.getByRole('menuitem', { name: /待办清单助手/ }).click()
  await expect(detail).toContainText('订单协作助手 → 待办清单助手')
  await expect(detail).toContainText('待办清单（2 项）')
  await expect(detail.locator('ol li')).toHaveText(['核对订单', '联系仓库'])
  await expect(detail.getByRole('button', { name: '上游调用' })).toBeVisible()
}
