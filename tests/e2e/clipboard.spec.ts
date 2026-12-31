import { expect, test } from '@playwright/test'
import { gatewaySpace } from './gateway-fixture.js'

test('内网 HTTP 可在接入弹窗复制命令，拒绝写入时保留手动复制提示', async ({ page }) => {
  const { dispose } = await gatewaySpace(page.request, '内网接入')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  try {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/workspace')
    await button('接入智能体').click()
    await button('已支持 A2A').click()
    const dialog = page.getByRole('dialog', { name: '接入智能体' })
    await dialog.getByRole('radio', { name: /Connector/ }).check()
    const copy = dialog.getByRole('button', { name: /复制.*4400/ })
    const command = await dialog.locator('pre:visible').innerText()
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    })
    await copy.click()
    await expect(dialog.getByText('已复制', { exact: true })).toBeVisible()
    await expect(copy).toBeFocused()
    await page.screenshot({
      path: test.info().outputPath('connector-copy.png'),
      animations: 'disabled',
    })
    const copied = await page.evaluate(async () => {
      Reflect.deleteProperty(navigator, 'clipboard')
      return navigator.clipboard.readText()
    })
    expect(copied.replaceAll('\r\n', '\n')).toBe(command)

    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => {
        throw new DOMException('Denied', 'NotAllowedError')
      }
    })
    await copy.click()
    await expect(dialog.getByText('请选中内容手动复制')).toBeVisible()
  } finally {
    await dispose()
  }
})
