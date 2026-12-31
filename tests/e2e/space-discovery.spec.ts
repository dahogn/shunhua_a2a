import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { register } from './signup.js'

const headers = { 'X-Shunhua': 'web' }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const join = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) })

test('从发现空间申请、审核到复制已加入空间的 A2A 目录地址', async ({
  page: owner,
  browser,
  baseURL,
}) => {
  test.setTimeout(60000)
  const guest = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const name = '服务集成 ' + randomUUID().slice(0, 8)
  const description = '数据组的报表与清单工具'
  let path: string | undefined
  try {
    for (const [page, user] of [
      [owner, '团队负责人'],
      [guest, '分析组成员'],
    ] as const) {
      const signup = await register(page, {
        name: user,
        email: randomUUID() + '@example.test',
        password: randomUUID(),
      })
      expect(signup.ok()).toBe(true)
      await page.clock.install()
      await page.goto('/workspace')
    }
    await button(owner, '创建空间').click()
    const create = owner.getByRole('dialog', { name: '创建空间' })
    await expect(create.getByRole('checkbox')).toBeChecked()
    await create.getByLabel('空间名称').fill(name)
    await create.getByLabel('空间简介').fill(description)
    const created = owner.waitForResponse('**/api/spaces')
    await button(owner, '确认创建').click()
    const { id } = await (await created).json()
    path = '/api/spaces/' + id
    await expect(owner.getByRole('heading', { name })).toBeVisible()
    await button(guest, '发现空间').click()
    const search = guest.getByRole('searchbox', { name: '搜索空间' })
    const item = join(guest, name)
    await search.fill('没有匹配 ' + randomUUID())
    await expect(guest.getByText('没有匹配的公开空间')).toBeVisible()
    await search.fill(description)
    await expect(item).toContainText(description)
    await expect(item).toContainText('团队负责人')
    await expect(item).toContainText('0 个智能体')
    const ownerSearch = guest.waitForResponse((response) => {
      const url = new URL(response.url())
      return url.pathname === '/api/spaces/discover' && url.searchParams.get('q') === '团队负责人'
    })
    await search.fill('团队负责人')
    expect((await ownerSearch).ok()).toBe(true)
    await expect(item).toContainText(description)
    await expect(item.locator('code')).toHaveCount(0)
    await item.getByRole('button', { name: /申请加入/ }).press('Enter')
    const note = guest.getByRole('dialog').getByLabel('申请说明')
    await expect(note).toBeFocused()
    await note.fill('希望在周报中调用清单助手。')
    await button(guest, '提交申请').click()
    await expect(item).toContainText('待审核')
    await guest.getByLabel('仅看我的申请').check()
    await item.getByRole('button', { name: /撤回申请/ }).click()
    await expect(guest.getByRole('dialog', { name: '撤回申请' })).toBeVisible()
    await owner.clock.fastForward(16000)
    await button(owner, '审核「' + name + '」的 1 条加入申请').click()
    await expect(owner.getByText('希望在周报中调用清单助手。')).toBeVisible()
    await owner.getByRole('button', { name: /^拒绝/ }).click()
    await button(owner, '确认拒绝').click()
    await expect(owner.getByRole('heading', { name: /加入申请/ })).toHaveCount(0)
    await guest.clock.fastForward(16000)
    await expect(item).toContainText('未通过')
    await expect(guest.getByRole('dialog')).toHaveCount(0)
    await item.getByRole('button', { name: /重新申请/ }).click()
    await expect(note).toHaveValue('')
    await note.fill('已确认使用范围，申请接入每周报表。')
    await button(guest, '提交申请').click()
    await expect(item).toContainText('待审核')
    await owner.clock.fastForward(16000)
    await expect(owner.getByText('已确认使用范围，申请接入每周报表。')).toBeVisible()
    await owner.getByRole('button', { name: /^通过/ }).click()
    await button(owner, '确认通过').click()
    await expect(owner.getByText('普通成员', { exact: true })).toBeVisible()
    await guest.clock.fastForward(16000)
    await expect(item).toContainText('普通成员')
    await expect(item).toContainText('团队负责人')
    await expect(item).toContainText('0 个智能体')

    await button(owner, '设置展示范围').click()
    const edit = owner.getByRole('dialog', { name: '设置展示范围' })
    await edit.getByRole('checkbox').uncheck()
    await expect(edit).toContainText('已有成员和邀请不受影响')
    await edit.getByRole('button', { name: '保存' }).click()
    await expect(owner.getByText('空间展示 · 仅限邀请')).toBeVisible()
    await guest.clock.fastForward(16000)
    await expect(item).toContainText('仅限邀请')
    const catalog = baseURL + '/spaces/' + id + '/agents'
    await expect(item.locator('code')).toHaveText(catalog)
    await guest.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await guest.bringToFront()
    await item.getByRole('button', { name: /复制.*A2A 目录地址/ }).click()
    await expect.poll(() => guest.evaluate(() => navigator.clipboard.readText())).toBe(catalog)
    expect((await guest.request.get(catalog)).status()).toBe(401)
    const keyPath = path + '/me/key'
    expect((await guest.request.post(keyPath, { headers })).ok()).toBe(true)
    const { key } = await (await guest.request.post(keyPath + '/reveal', { headers })).json()
    const result = await guest.request.get(catalog, { headers: { Authorization: 'Bearer ' + key } })
    expect(result.ok()).toBe(true)
    expect(await result.json()).toEqual([])
    await item.getByRole('button', { name: /进入空间/ }).click()
    await button(guest, '开发者设置').click()
    await expect(guest.getByRole('textbox', { name: '空间目录地址' })).toHaveValue(catalog)
    await button(guest, '空间设置').click()
    await expect(guest.getByText('空间展示 · 仅限邀请')).toBeVisible()
    await expect(button(guest, '设置展示范围')).toHaveCount(0)
  } finally {
    await guest.close()
    if (path)
      expect.soft((await owner.request.delete(path, { headers, data: { name } })).ok()).toBe(true)
  }
})
