import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { gatewaySpace } from './gateway-fixture.js'
import { register, signupWithRetry } from './signup.js'

const headers = { 'X-Shunhua': 'web' }
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const menu = (page: Page, space: string) =>
  page.getByRole('button', { name: `管理空间「${space}」`, exact: true })

test('主题选择在刷新后保留，跟随系统时响应外观变化', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/login')
  const root = page.locator('html')
  await expect(root).toHaveClass(/\blight\b/)
  await click(page, '切换主题')
  await page.getByRole('menuitem', { name: '深色' }).click()
  await expect(root).toHaveClass(/\bdark\b/)
  await page.reload()
  await expect(root).toHaveClass(/\bdark\b/)
  await click(page, '切换主题')
  await page.getByRole('menuitem', { name: '跟随系统' }).click()
  await expect(root).toHaveClass(/\blight\b/)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(root).toHaveClass(/\bdark\b/)
})

test('平台用户列表仅在查看时定时更新，主题入口位于页面顶部', async ({ page }) => {
  const admin = { id: 'admin', name: '管理员', email: 'admin@example.test', role: 'ADMIN' }
  const users = [admin]
  const memberships = [{ role: 'MEMBER', space: { id: 'lab', name: '实验室' } }]
  let requests = 0
  await page.clock.install()
  await page.route('**/api/me', (route) =>
    route.fulfill({ json: { user: admin, memberships, invitations: [] } }),
  )
  await page.route('**/api/spaces/lab/summary?*', (route) =>
    route.fulfill({
      json: { members: 1, published: 0, services: [], recent: [], calls: 0, errors: 0 },
    }),
  )
  await page.route('**/api/admin/users?*', (route) => {
    requests++
    return route.fulfill({
      json: {
        items: users.map((u) => ({ ...u, createdAt: new Date().toISOString(), spaceCount: 1 })),
        total: users.length,
        stats: { total: users.length },
      },
    })
  })
  await page.goto('/workspace')
  await click(page, '账户菜单')
  await expect(page.getByRole('menu')).toHaveAttribute('data-side', 'top')
  await page.getByRole('menuitem', { name: '平台管理' }).click()
  await expect(page.getByRole('main').getByText(admin.email)).toBeVisible()
  await expect(page.getByRole('button', { name: '刷新', exact: true })).toHaveCount(0)
  await expect(
    page.locator('main > header').getByRole('button', { name: '切换主题' }),
  ).toBeVisible()
  await expect(
    page.getByRole('complementary').getByRole('link', { name: '文档中心' }),
  ).toBeVisible()
  users.push({ id: 'new', name: '新成员', email: 'new@example.test', role: 'USER' })
  await page.clock.fastForward(15000)
  await expect(page.getByText('新成员')).toBeVisible()
  expect(requests).toBe(2)
  await click(page, '实验室')
  await expect(page.getByRole('heading', { name: '实验室' })).toBeVisible()
  const nextSync = page.waitForResponse('**/api/me')
  await page.clock.fastForward(30000)
  await nextSync
  expect(requests).toBe(2)
})

test('侧栏管理其他空间时保留正在查看的空间和页面', async ({ page }) => {
  await register(page, {
    name: '空间所有者',
    email: randomUUID() + '@example.test',
    password: randomUUID(),
  })
  for (const name of ['工作空间', '临时项目']) {
    expect((await page.request.post('/api/spaces', { headers, data: { name } })).ok()).toBe(true)
  }
  await page.goto('/workspace')
  await click(page, '空间设置')
  const current = page.getByRole('heading', { name: '工作空间', exact: true })
  const target = menu(page, '临时项目')
  const edit = page.getByRole('textbox', { name: '新空间名称' })
  await target.focus()
  await expect(target).toHaveCSS('opacity', '1')
  await target.press('Enter')
  await page.getByRole('menuitem', { name: '重命名' }).press('Enter')
  await expect(edit).toBeFocused()
  await edit.fill('不保存')
  await edit.press('Escape')
  await expect(target).toBeFocused()
  await page.getByRole('button', { name: '临时项目', exact: true }).hover()
  await expect(target).toHaveCSS('opacity', '1')
  await target.click()
  await page.getByRole('menuitem', { name: '重命名' }).click()
  await expect(edit).toHaveValue('临时项目')
  await edit.fill('旧项目')
  await current.click()
  await menu(page, '旧项目').click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  const dialog = page.getByRole('dialog', { name: '永久删除空间' })
  await expect(dialog).toContainText('旧项目')
  await dialog.getByRole('textbox').fill('旧项目')
  await dialog.getByRole('button', { name: '永久删除' }).click()
  await expect(menu(page, '旧项目')).toHaveCount(0)
  await expect(current).toBeVisible()
  await expect(page.getByRole('button', { name: '工作空间', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
})

test('注册、登录、邀请加入与分级管理', async ({ page: owner, browser }) => {
  test.setTimeout(60000)
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } })
  // 推进真实页面的轮询计时器，跨账号的变更仍须通过网络同步到界面。
  await owner.clock.install()
  await guest.clock.install()
  const password = randomUUID()
  const email = 'shunhua-e2e-' + randomUUID() + '@example.test'
  const other = 'shunhua-e2e-' + randomUUID() + '@example.test'
  const name = '协作测试 ' + randomUUID().slice(0, 8)
  await owner.goto('/workspace')
  await expect(owner).toHaveURL(/\/login$/)
  expect(await (await owner.request.get('/api/session')).json()).toEqual({ signedIn: false })
  await owner.getByRole('link', { name: '注册账号' }).click()
  await expect(owner).toHaveURL(/\/register$/)
  await owner.getByLabel('姓名').fill('小王')
  await owner.getByLabel('邮箱').fill(email)
  await owner.getByLabel('密码', { exact: true }).fill(password)
  const response = await signupWithRetry(async () => {
    const signupResponse = owner.waitForResponse('**/api/auth/sign-up/email')
    await click(owner, '创建账号')
    return signupResponse
  })
  expect(response.ok()).toBe(true)
  await expect(owner).toHaveURL(/\/workspace$/)
  expect(await (await owner.request.get('/api/session')).json()).toEqual({ signedIn: true })
  await owner.getByRole('link', { name: '返回 Shunhua 官网' }).click()
  await expect(owner).toHaveURL('/')
  await expect(
    owner.getByRole('banner').getByRole('link', { name: '进入工作空间' }),
  ).toHaveAttribute('href', '/workspace')
  await owner.goto('/register')
  await expect(owner).toHaveURL(/\/workspace$/)
  await click(owner, '创建空间')
  await owner.getByLabel('空间名称').fill(name)
  await click(owner, '确认创建')
  await expect(owner.getByRole('heading', { name })).toBeVisible()
  await expect(owner.getByRole('button', { name: '空间概览' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(owner.getByRole('button', { name: '接入智能体' })).toBeVisible()
  await owner.screenshot({ path: test.info().outputPath('new-space.png') })
  await click(owner, '空间设置')
  const me = await (await owner.request.get('/api/me')).json()
  expect(me.memberships[0].role).toBe('OWNER')
  expect(Object.keys(me.user).sort()).toEqual([
    'disabled',
    'email',
    'emailVerified',
    'id',
    'mustChangePassword',
    'name',
    'role',
  ])
  const path = '/api/spaces/' + me.memberships[0].space.id
  expect((await owner.request.delete(path + '/members/' + me.user.id, { headers })).status()).toBe(
    403,
  )
  expect((await guest.request.get(path + '/members')).status()).toBe(401)
  expect((await guest.request.get(path + '/canvas')).status()).toBe(401)
  expect((await owner.request.post('/api/spaces', { data: { name } })).status()).toBe(403)
  expect(
    (
      await owner.request.post('/api/spaces', {
        headers: { ...headers, Origin: 'https://other.example.test' },
        data: { name },
      })
    ).status(),
  ).toBe(403)

  const signup = await register(guest, { name: '小李', email: other, password, role: 'ADMIN' })
  expect(signup.ok()).toBeTruthy()
  const { user } = await (await guest.request.get('/api/me')).json()
  expect(user.role).toBe('USER')
  expect((await guest.request.get('/api/admin/users')).status()).toBe(403)
  expect(
    (
      await guest.request.patch('/api/admin/users/' + me.user.id, {
        headers,
        data: { disabled: true },
      })
    ).status(),
  ).toBe(403)
  expect((await guest.request.get(path + '/members')).status()).toBe(403)
  const summary = path + '/summary?from=' + new Date().toISOString()
  expect((await guest.request.get(summary)).status()).toBe(403)
  const rename = (page: Page, name: string) => page.request.patch(path, { headers, data: { name } })
  const removeSpace = (page: Page, name: string) =>
    page.request.delete(path, { headers, data: { name } })
  expect((await rename(guest, '越权')).status()).toBe(403)
  expect((await removeSpace(guest, name)).status()).toBe(403)
  expect((await rename(owner, '  ')).status()).toBe(400)
  expect((await rename(owner, 'a'.repeat(65))).status()).toBe(400)
  expect((await guest.request.get(path + '/canvas')).status()).toBe(403)
  await guest.goto('/workspace')
  await expect(guest.getByRole('heading', { name: '创建第一个空间' })).toBeVisible()
  await click(guest, '查看示例回放')
  const demo = guest.getByRole('dialog', { name: 'Research Lab · 示例回放' })
  await demo.getByRole('button', { name: '文献检索助手' }).click()
  await expect(demo).toContainText('返回文献')
  expect(await demo.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await guest.screenshot({ path: test.info().outputPath('demo.png') })
  await click(guest, '关闭示例回放')
  await expect(guest.getByRole('button', { name: '切换主题' })).toBeInViewport()
  const docsTab = guest.waitForEvent('popup')
  await guest.getByRole('link', { name: '文档中心' }).click()
  const docs = await docsTab
  await expect(docs).toHaveURL(/\/docs\/$/)
  await docs.close()
  await click(guest, '账户菜单')
  await expect(guest.getByRole('menuitem', { name: '平台管理' })).toHaveCount(0)
  await guest.getByRole('menuitem', { name: '设置' }).click()
  const settings = guest.getByRole('dialog', { name: '设置' })
  await expect(settings).toBeInViewport({ ratio: 1 })
  await settings.getByText('深色').click()
  await expect(guest.locator('html')).toHaveClass(/\bdark\b/)
  await settings.getByText('浅色').click()
  await expect(guest.locator('html')).toHaveClass(/\blight\b/)
  await settings.getByRole('group', { name: '主题' }).getByText('跟随系统').click()
  await guest.emulateMedia({ colorScheme: 'dark' })
  await expect(guest.locator('html')).toHaveClass(/\bdark\b/)
  await click(guest, '关闭设置')
  await expect(guest.getByRole('button', { name: '账户菜单' })).toBeFocused()
  await click(guest, '账户菜单')
  await guest.getByRole('menuitem', { name: '退出登录' }).click()
  await expect(guest).toHaveURL(/\/login$/)
  await expect(guest.getByRole('heading', { name: '欢迎回来' })).toBeVisible()
  expect((await guest.request.get('/api/me')).status()).toBe(401)
  await click(owner, '邀请成员')
  await owner.getByLabel('成员邮箱').fill(other)
  await click(owner, '发送邀请')
  await expect(owner.getByText('等待加入')).toBeVisible()
  expect(
    (await owner.request.post(path + '/invitations', { headers, data: { email: other } })).status(),
  ).toBe(409)
  await guest.getByLabel('邮箱').fill(other)
  await guest.getByLabel('密码', { exact: true }).fill(password)
  await click(guest, '登录')
  await expect(guest).toHaveURL(/\/workspace$/)
  await expect(guest.getByRole('button', { name: '接受邀请' })).toBeVisible()
  const invitation = (await (await guest.request.get('/api/me')).json()).invitations[0]
  const accept = path + '/invitations/' + invitation.id + '/accept'
  expect((await owner.request.post(accept, { headers })).status()).toBe(404)
  await click(guest, '接受邀请')
  await click(guest, '确认加入')
  await expect(guest.getByRole('heading', { name })).toBeVisible()
  await expect(guest.getByRole('button', { name: '空间概览' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(guest.getByRole('button', { name: '接入智能体' })).toBeVisible()
  expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await guest.screenshot({ path: test.info().outputPath('joined-mobile.png') })
  await click(guest, '空间设置')
  await expect(guest.getByText('普通成员')).toBeVisible()
  const theme = guest.locator('main > header').getByRole('button', { name: '切换主题' })
  await expect(theme).toBeInViewport()
  await theme.click()
  await guest.getByRole('menuitem', { name: '深色' }).click()
  await expect(guest.locator('html')).toHaveClass(/\bdark\b/)
  expect((await guest.request.post(accept, { headers })).status()).toBe(404)
  await expect(guest.getByRole('button', { name: '邀请成员' })).toHaveCount(0)
  await expect(menu(guest, name)).toHaveCount(0)
  expect((await rename(guest, '普通成员')).status()).toBe(403)
  expect((await removeSpace(guest, name)).status()).toBe(403)
  const target = path + '/members/' + user.id
  expect((await guest.request.patch(target, { headers, data: { role: 'ADMIN' } })).status()).toBe(
    403,
  )
  expect((await owner.request.patch(target, { headers, data: { role: 'OWNER' } })).status()).toBe(
    400,
  )
  await owner.clock.fastForward(15000)
  await expect(owner.getByRole('button', { name: '设为管理员' })).toBeVisible()
  await click(owner, '设为管理员')
  await click(owner, '确认更改')
  await expect(owner.getByText('管理员', { exact: true })).toBeVisible()
  await guest.clock.fastForward(15000)
  await expect(guest.getByRole('button', { name: '邀请成员' })).toBeVisible()
  await click(guest, '账户菜单')
  await expect(guest.getByRole('menuitem', { name: '设置' })).toBeVisible()
  await expect(guest.getByRole('menuitem', { name: '平台管理' })).toHaveCount(0)
  expect((await guest.request.get('/api/admin/users')).status()).toBe(403)
  await guest.keyboard.press('Escape')
  await expect(menu(guest, name)).toHaveCSS('opacity', '1')
  await menu(guest, name).click()
  await expect(guest.getByRole('menuitem', { name: '删除' })).toHaveCount(0)
  await guest.getByRole('menuitem', { name: '重命名' }).click()
  const edit = guest.getByRole('textbox', { name: '新空间名称' })
  await expect(edit).toBeFocused()
  await expect(edit).toHaveValue(name)
  await edit.fill('  新项目  ')
  await edit.press('Enter')
  await expect(guest.getByRole('heading', { name: '新项目' })).toBeVisible()
  expect((await removeSpace(guest, '新项目')).status()).toBe(403)
  expect((await guest.request.get(path + '/deletion-preview')).status()).toBe(403)
  expect((await removeSpace(owner, name)).status()).toBe(409)
  expect((await rename(owner, name)).ok()).toBe(true)
  expect((await guest.request.delete(path + '/members/' + me.user.id, { headers })).status()).toBe(
    403,
  )
  await click(owner, '设为普通成员')
  await click(owner, '确认更改')
  await expect(owner.getByRole('button', { name: '设为管理员' })).toBeVisible()
  expect(
    (await guest.request.post(path + '/invitations', { headers, data: { email } })).status(),
  ).toBe(403)
  await click(guest, '调用拓扑')
  await expect(guest.getByText('0 次调用')).toBeVisible()
  await click(owner, '移除')
  const removed = owner.waitForResponse(
    (r) => r.request().method() === 'DELETE' && r.url().endsWith(target),
  )
  await click(owner, '确认移除')
  expect((await removed).ok()).toBe(true)
  expect((await guest.request.get(summary)).status()).toBe(403)
  await expect(owner.getByText(other)).toHaveCount(0)
  await expect(guest.getByText('0 次调用')).toHaveCount(0)
  expect((await guest.request.get(path + '/canvas')).status()).toBe(403)
  expect((await guest.request.get(path + '/members')).status()).toBe(403)
  const invite = async () =>
    (
      await (
        await owner.request.post(path + '/invitations', { headers, data: { email: other } })
      ).json()
    ).id
  const withdrawn = path + '/invitations/' + (await invite())
  expect((await owner.request.delete(withdrawn, { headers })).ok()).toBeTruthy()
  expect((await guest.request.post(withdrawn + '/accept', { headers })).status()).toBe(404)
  const declined = path + '/invitations/' + (await invite())
  expect((await guest.request.delete(declined, { headers })).ok()).toBeTruthy()
  expect((await guest.request.post(declined + '/accept', { headers })).status()).toBe(404)
  const pending = path + '/invitations/' + (await invite())
  expect((await guest.request.post(pending + '/accept', { headers })).ok()).toBe(true)
  await guest.reload()
  await click(guest, '空间设置')
  await expect(guest.getByRole('heading', { name })).toBeVisible()
  const second = await owner.request.post('/api/spaces', { headers, data: { name: '保留空间' } })
  const secondPath = '/api/spaces/' + (await second.json()).id
  await owner.request.post(secondPath + '/invitations', { headers, data: { email: other } })
  await owner.clock.fastForward(15000)
  await expect(menu(owner, '保留空间')).toBeVisible()
  await menu(owner, name).click()
  await owner.getByRole('menuitem', { name: '删除' }).click()
  const confirm = owner.getByRole('dialog', { name: '永久删除空间' })
  await expect(confirm).toContainText('2 名成员')
  await expect(confirm).toContainText(me.memberships[0].space.id)
  const submit = confirm.getByRole('button', { name: '永久删除' })
  const input = confirm.getByLabel('输入当前空间名称以确认删除')
  await input.fill('保留空间')
  await expect(submit).toBeDisabled()
  await input.fill(name)
  await submit.click()
  await expect(owner.getByRole('button', { name: '保留空间', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(owner.getByRole('button', { name: '空间概览', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await guest.clock.fastForward(15000)
  await expect(guest.getByText(/已不可用/)).toBeVisible()
  await expect(guest.getByRole('heading', { name: '创建第一个空间' })).toBeVisible()
  await click(guest, '接受邀请')
  await click(guest, '确认加入')
  await expect(guest.getByRole('heading', { name: '保留空间' })).toBeVisible()
  await guest.close()
})

test('单个面板下载中断后可切换到其他页签，刷新后能重新进入', async ({ page }) => {
  test.skip(!!process.env.WEB_URL, '只在本地生产构建模拟脚本下载中断')
  const { dispose } = await gatewaySpace(page.request, '面板恢复')
  try {
    await page.goto('/workspace')
    await expect(page.getByRole('heading', { name: '和团队分享第一个智能体' })).toBeVisible()
    await page.route(/\.js$/, (route) => route.abort(), { times: 1 })
    await click(page, '开发者设置')
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('这部分内容加载失败。')
    await expect(alert.getByRole('button', { name: '刷新页面' })).toBeVisible()
    await click(page, '空间设置')
    await expect(page.getByRole('button', { name: '邀请成员', exact: true })).toBeVisible()
    await page.reload()
    await click(page, '开发者设置')
    await expect(page.getByRole('heading', { name: /开发者接入指南/ })).toBeVisible()
  } finally {
    await dispose()
  }
})

test('桌面空空间首次打开示例和接入向导，关闭后恢复焦点并清空草稿', async ({ page }) => {
  const { dispose } = await gatewaySpace(page.request, '接入体验')
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/workspace')
    await expect(page.getByRole('heading', { name: '和团队分享第一个智能体' })).toBeVisible()
    const replay = page.getByRole('button', { name: '查看示例回放' })
    await replay.click()
    const demo = page.getByRole('dialog', { name: 'Research Lab · 示例回放' })
    await demo.getByRole('button', { name: '文献检索助手' }).click()
    await expect(demo).toContainText('返回文献')
    await click(page, '关闭示例回放')
    await expect(demo).toBeHidden()
    await expect(replay).toBeFocused()

    const create = page.getByRole('dialog', { name: '接入智能体' })
    const address = create.getByLabel('Agent Card URL', { exact: true })
    const cancel = create.getByRole('button', { name: '取消', exact: true })
    await click(page, '接入智能体')
    await expect(create).toContainText('语言和框架不限')
    await expect(create).toContainText('在空间目录按技能查找服务')
    await expect(create).toContainText('在调用拓扑查看谁调用了谁')
    await expect(create.getByText(/Node\.js/)).toHaveCount(0)
    await expect(create.locator('button[type=submit]')).toHaveCount(0)
    await click(page, '尚未支持 A2A')
    await expect(create.getByRole('link', { name: '开发 A2A Server' })).toHaveAttribute(
      'href',
      '/docs/guides/build-server/',
    )
    await expect(create.getByRole('link', { name: '为已有智能体适配 A2A' })).toHaveAttribute(
      'href',
      '/docs/guides/adapt/',
    )
    await expect(create.getByRole('link', { name: /Python 示例/ })).toHaveAttribute(
      'href',
      '/docs/examples/python/',
    )
    const assistant = create.locator('summary').filter({ hasText: 'Codex' })
    await assistant.press('Enter')
    await expect(create.locator('pre:visible')).toContainText('沿用项目语言')
    await expect(create.locator('pre:visible')).not.toContainText('Node.js')
    await assistant.press('Space')
    await expect(create.locator('pre:visible')).toHaveCount(0)
    await click(page, '选择接入方式')
    await expect(create.getByRole('tab', { name: /Server/ })).toBeFocused()
    await address.fill('https://draft.example.test/card')
    await click(page, '返回')
    await click(page, '已支持 A2A')
    await expect(address).toHaveValue('https://draft.example.test/card')
    const auth = create.getByRole('combobox', { name: '服务端认证' })
    await auth.press('Enter')
    const manual = page.getByRole('group', { name: '手动配置' })
    await expect(manual.getByRole('option')).toHaveCount(5)
    await page.keyboard.press('Escape')
    await expect(auth).toBeFocused()
    await expect(auth).toHaveText('匿名访问')
    await auth.press('Enter')
    await page.keyboard.press('ArrowDown')
    await expect(manual.getByRole('option', { name: 'Bearer Token' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(create.getByLabel('上游 Bearer 令牌')).toBeVisible()
    await cancel.click()
    await expect(create).toBeHidden()
    await expect(page.getByRole('button', { name: '接入智能体' })).toBeFocused()
    await page.getByRole('button', { name: /开发或适配 A2A/ }).click()
    await create.locator('summary').filter({ hasText: 'Node.js' }).click()
    await click(page, '填入本机示例地址')
    await expect(address).toHaveValue('http://127.0.0.1:4400/.well-known/agent-card.json')
    await cancel.click()
    await expect(create).toBeHidden()
    await click(page, '接入智能体')
    await click(page, '已支持 A2A')
    await expect(address).toBeEditable()
    await expect(address).toHaveValue('')
    await click(page, '填入私有部署示例')
    await expect(address).toHaveValue('http://starter:4400/.well-known/agent-card.json')
    await create.getByRole('radio', { name: /Connector/ }).check()
    await expect(create).toContainText('shunhua connect http://127.0.0.1:4400')
    await expect(create.getByRole('link', { name: '安装与接入说明' })).toHaveAttribute(
      'href',
      '/docs/guides/connector/',
    )
    await click(page, '完成并刷新')
    await expect(create).toBeHidden()

    await click(page, '开发者设置')
    await expect(page.getByRole('heading', { name: /开发者接入指南/ })).toBeVisible()
    await click(page, '空间设置')
    await expect(page.getByRole('button', { name: '邀请成员', exact: true })).toBeVisible()
    await click(page, '智能体')
    await expect(page.getByRole('heading', { name: '还没有智能体' })).toBeVisible()
  } finally {
    await dispose()
  }
})
