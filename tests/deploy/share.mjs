/* global console */
import { expect } from '@playwright/test'
import { share } from '../connector/peer.ts'

// API 和同事的智能体位于隔离的 Compose 部署。本机服务只监听宿主的 127.0.0.1。
export async function verifySharing({ browser, page, baseURL, space, post, list, a, b }) {
  const local = await browser.newPage({ baseURL })
  let peer
  try {
    peer = await share(local.request, baseURL, space, b.id, async (email) => {
      const result = await post('/api/spaces/' + space + '/invitations', { email })
      return result.id
    })
    await page.getByRole('button', { name: '智能体', exact: true }).click()
    const tile = page.getByRole('article').filter({ hasText: '本机校对' })
    await tile.getByRole('button', { name: '在线体验' }).click({ timeout: 10000 })
    const dialog = page.getByRole('dialog')
    const input = dialog.getByLabel('消息', { exact: true })
    await input.fill('请核对设备清单')
    await input.press('Enter')
    await expect(dialog.locator('article .is-assistant')).toContainText('请核对设备清单')
    await dialog.getByRole('button', { name: '新对话', exact: true }).click()
    await input.fill('生成样例产物')
    await input.press('Enter')
    await expect(dialog.getByRole('log').locator('section')).toContainText('舜华')
    await page.screenshot({ path: 'output/deploy/connector-service.png', animations: 'disabled' })
    await page.keyboard.press('Escape')

    // 容器 A 仅持本身的 Token。它用官方 SDK 读取网关卡片，经回环 Agent 委托容器 B。
    await a.call(peer.id, '已核对 资料助手已核对')
    const { items, total } = await list()
    expect(total).toBe(10)
    const [child, parent, artifact, reply] = items
    for (const row of [child, parent, artifact, reply]) expect(row.status).toBe('OK')
    expect(reply).toMatchObject({ callerName: '验收成员', targetId: peer.id })
    expect(artifact).toMatchObject({
      callerName: '验收成员',
      targetId: peer.id,
      taskState: 'TASK_STATE_COMPLETED',
    })
    expect(parent).toMatchObject({ caller: 'agent:' + a.id, targetId: peer.id })
    expect(child).toMatchObject({
      caller: 'agent:' + peer.id,
      targetId: b.id,
      taskState: 'TASK_STATE_COMPLETED',
      traceId: parent.traceId,
      parentSpanId: parent.spanId,
      parentInvocationId: parent.id,
    })
    await page.getByRole('button', { name: '调用记录', exact: true }).click()
    await expect(page.getByText('共 10 条')).toBeVisible()
    await page.screenshot({ path: 'output/deploy/delegated-calls.png', animations: 'disabled' })
    console.log('宿主回环服务与容器互通，Console 的回复和产物、官方 SDK 的委托和身份均已核对')
  } finally {
    await peer?.stop()
    await local.close()
  }
}
