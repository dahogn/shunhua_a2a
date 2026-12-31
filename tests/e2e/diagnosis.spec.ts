import { randomUUID } from 'node:crypto'
import { Message, Part, SendMessageRequest } from '@a2a-js/sdk'
import { expect, test } from '@playwright/test'
import type { InvocationPage } from '../../packages/contracts/src/index.js'
import { gatewaySpace, sdkClient } from './gateway-fixture.js'
import { protocolAgent } from './protocol-agent.js'

test('委托已送达后断开，核实原调用并按目标对照恢复后的新业务', async ({ page, baseURL }) => {
  test.skip(!!process.env.WEB_URL, '需要放行本地 SDK 服务')
  test.setTimeout(60_000)
  const { request } = page
  const { base, space, post, issue, dispose } = await gatewaySpace(request, '统计协作')
  const address = (id: string) => baseURL + '/spaces/' + space + '/agents/' + id + '/'
  const register = async ({ rpc, token }: { rpc: string; token: string }, client = false) =>
    (
      await post(base + '/registry', {
        client,
        cardUrl: new URL('/.well-known/agent-card.json', rpc).href,
        upstream: { mode: 'bearer', token, url: rpc },
      })
    ).id as string
  const stats = await protocolAgent(5249, undefined, { name: '数据校对' })
  let lead: typeof stats | undefined
  try {
    const target = await register(stats)
    let key = ''
    lead = await protocolAgent(5248, undefined, {
      name: '汇总助手',
      async reply(message, headers) {
        const link = headers['x-shunhua-invocation-link']
        const parent = headers.traceparent
        if (typeof link !== 'string' || typeof parent !== 'string') throw new Error('未收到上下文')
        const res = await fetch(address(target), {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'A2A-Version': '1.0',
            'X-Shunhua-Parent-Link': link,
            traceparent: parent,
            Authorization: 'Bearer ' + key,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: randomUUID(),
            method: 'SendMessage',
            params: {
              message: {
                role: 'ROLE_USER',
                parts: message.parts.map((part) => Part.toJSON(part)),
                messageId: message.messageId === 'first' ? 'drop-after-receipt' : 'new-batch',
              },
            },
          }),
        })
        const reply = await res.json()
        if (reply.error) return Message.fromJSON({ parts: [{ text: '校对结果待确认' }] }).parts
        return Message.fromJSON(reply.result.message).parts
      },
    })
    const root = await register(lead, true)
    key = await issue(base + '/registry/' + root + '/key')
    const user = await sdkClient(address(root), await issue())
    const run = (messageId: string, text: string) =>
      user.sendMessage(
        SendMessageRequest.fromJSON({
          message: { messageId, role: 'ROLE_USER', parts: [{ text }] },
        }),
      )
    const records = async (): Promise<InvocationPage> =>
      (await request.get(base + '/invocations?order=asc')).json()
    expect(JSON.stringify(await run('first', '核对第一批样本'))).toContain('校对结果待确认')
    const [first, broken] = (await records()).items
    expect(first).toMatchObject({ status: 'OK', targetId: root })
    expect(broken).toMatchObject({
      status: 'ERROR',
      caller: 'agent:' + root,
      targetId: target,
      parentInvocationId: first.id,
      traceId: first.traceId,
      parentSpanId: first.spanId,
      failure: 'CONNECTION',
      forwardedAt: expect.any(String),
      firstResponseAt: null,
    })
    expect(stats.received).toHaveLength(1)
    await page.setViewportSize({ width: 1480, height: 960 })
    await page.goto('/workspace')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const shot = (name: string) =>
      page.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' })
    await button('调用记录').click()
    const rows = page.locator('tbody tr')
    const affected = rows.filter({ hasText: '结果未知' })
    await affected.getByText('SendMessage').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('上游连接中断 · 结果未知')
    await expect(dialog).toContainText('GetTask')
    await expect(dialog).toContainText('避免重复提交')
    await dialog.getByRole('tab', { name: '关联调用' }).click()
    await expect(dialog.getByRole('tabpanel')).toContainText('统计协作 → 汇总助手')
    await expect(dialog.getByRole('tabpanel')).toContainText('汇总助手 → 数据校对')
    await shot('failure')
    await dialog.getByRole('tab', { name: '调用信息' }).click()
    await expect(dialog).toContainText(broken.id)
    await expect(dialog).toContainText('RPC 错误码')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await affected.getByRole('button', { name: '对照此目标的全部结果 · 数据校对' }).click()
    await expect(rows).toHaveCount(1)
    expect(JSON.stringify(await run('second', '核对第二批样本'))).toContain('核对第二批样本')
    await button('刷新记录').click()
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('成功')
    await expect(rows.last()).toContainText('结果未知')
    await shot('restored')
    await rows.first().getByText('SendMessage').click()
    await expect(dialog).toContainText('核对第二批样本')
    await expect(dialog).not.toContainText('结果未知')
    const { total, items } = await records()
    expect(total).toBe(4)
    expect(items[3]).toMatchObject({
      status: 'OK',
      targetId: target,
      parentInvocationId: items[2].id,
    })
    expect(items[3].traceId).not.toBe(first.traceId)
    expect(
      stats.received.map(
        ({ params }) => (params as { message: { messageId: string } }).message.messageId,
      ),
    ).toEqual(['drop-after-receipt', 'new-batch'])

    // 父调用仍可见时，撤销下游观测权限也应移除详情中的子调用。
    const parent = async () => (await request.get(base + '/invocations/' + first.id)).json()
    expect(await parent()).toMatchObject({ childInvocations: [{ id: broken.id }] })
    const access = base + '/registry/' + target + '/access'
    const { revision, rules } = await (await request.get(access)).json()
    const updated = await request.put(access, {
      headers: { 'X-Shunhua': 'web' },
      data: { revision, rules: [{ ...rules[0], observe: false, readBody: false }] },
    })
    expect(updated.ok()).toBe(true)
    expect(await parent()).toMatchObject({ id: first.id, childInvocations: [] })
  } finally {
    lead?.server.close()
    stats.server.close()
    await dispose()
  }
})
