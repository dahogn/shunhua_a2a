/* global fetch, console */
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { chromium, expect } from '@playwright/test'

const project = 'shunhua-test-' + randomBytes(6).toString('hex')
const baseURL = 'http://127.0.0.1:4173'
const ports = [4411, 4412]
const cardUrl = (port) => 'http://gateway:' + port + '/.well-known/agent-card.json'
const secret = () => randomBytes(32).toString('hex')
const env = {
  ...process.env,
  COMPOSE_DISABLE_ENV_FILE: '1',
  COMPOSE_PROFILES: '',
  COMPOSE_ENV_FILES: '',
  BETTER_AUTH_URL: baseURL,
  BETTER_AUTH_SECRET: secret(),
  API_KEY_MASTER: secret(),
  POSTGRES_PASSWORD: secret(),
  GRPC_PUBLIC_URL: 'http://127.0.0.1:50414',
  SHUNHUA_WEB_PORT: '4173',
  SHUNHUA_GRPC_PORT: '50414',
  SHUNHUA_DB_PORT: '55414',
  TRUSTED_AGENT_CARD_URLS: ports.map(cardUrl).join(','),
  TRUSTED_AGENT_RPC_URLS: ports.map((p) => 'http://gateway:' + p + '/rpc').join(','),
  SHUNHUA_TRUSTED_PROXIES: '',
}
const docker = async (...args) =>
  (
    await promisify(execFile)('docker', args, {
      env,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    })
  ).stdout.trim()
const compose = (...args) => docker('compose', '-p', project, '-f', 'compose.private.yaml', ...args)
const peers = []

async function verifyDownloads(page) {
  await page.getByRole('button', { name: '智能体', exact: true }).click()
  await page.getByRole('button', { name: '接入智能体', exact: true }).click()
  await page.getByRole('button', { name: '已支持 A2A', exact: true }).click()
  await page.getByRole('radio', { name: /Connector/ }).check()
  const dialog = page.getByRole('dialog', { name: '接入智能体' })
  await expect(dialog).toContainText('shunhua login --server ' + baseURL)
  const select = dialog.getByRole('combobox', { name: '系统和处理器' })
  await select.click()
  await expect(page.getByRole('option')).toHaveCount(6)
  await page.getByRole('option', { name: /Apple Silicon/ }).click()
  const download = page.waitForEvent('download')
  await dialog.getByRole('link', { name: '下载 Connector' }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/-darwin-arm64\.zip$/)
  const bytes = await readFile(await file.path())
  expect(bytes.toString('ascii', 0, 2)).toBe('PK')
  const digest = createHash('sha256').update(bytes).digest('hex')
  await expect(dialog).toContainText(digest)
  const list = await dialog.getByRole('link', { name: 'SHA256SUMS' }).getAttribute('href')
  expect(await (await page.request.get(list)).text()).toBe(
    digest + '  ' + file.suggestedFilename() + '\n',
  )
  await page.screenshot({ path: 'output/deploy/connector-download.png', animations: 'disabled' })
  await dialog.getByRole('button', { name: '完成并刷新' }).click()
  console.log('控制台切换平台、下载 Connector 和核对 SHA-256 通过')
}

async function start(gateway, port, name) {
  const container = project + '-' + port
  const child = spawn(
    'docker',
    [
      'run',
      '--rm',
      '-i',
      '--init',
      '--network',
      'container:' + gateway,
      '--name',
      container,
      '--mount',
      'type=bind,source=' +
        resolve('tests/deploy/peer.mjs') +
        ',target=/workspace/peer.mjs,readonly',
      project + ':private',
      'node',
      'peer.mjs',
      name,
      String(port),
    ],
    { windowsHide: true },
  )
  peers.push({ child, container })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  child.stderr.on('data', (chunk) => {
    const location = chunk.toString().match(/peer\.mjs:\d+(:\d+)?/)
    if (location) console.error(name, location[0])
  })
  assert.equal((await lines.next()).value, 'ready')
  return async (command) => {
    child.stdin.write(JSON.stringify(command) + '\n')
    assert.equal((await lines.next()).value, 'verified')
  }
}

async function verify(browser) {
  const api = await compose('ps', '-q', 'api')
  const gateway = await compose('ps', '-q', 'gateway')
  assert.deepEqual((await compose('ps', '--services')).split(/\r?\n/).sort(), [
    'api',
    'db',
    'gateway',
  ])
  assert.equal((await fetch(baseURL)).status, 503)
  assert.equal((await fetch(baseURL + '/api/health')).status, 200)
  console.log('独立网关就绪')
  const page = await browser.newPage({
    baseURL,
    locale: 'zh-CN',
    viewport: { width: 1440, height: 920 },
  })
  const post = async (path, data = {}) => {
    const res = await page.request.post(path, { headers: { 'X-Shunhua': 'web' }, data })
    assert.ok(res.ok(), path + ' ' + res.status())
    return res.json().catch(() => null)
  }
  await post('/api/auth/sign-up/email', {
    name: '验收成员',
    email: randomUUID() + '@example.test',
    password: randomUUID(),
  })
  const { id: space } = await post('/api/spaces', { name: '独立网关验收' })
  const base = '/api/spaces/' + space
  const register = async (port, name) => {
    const send = await start(gateway, port, name)
    const { id } = await post(base + '/registry', { cardUrl: cardUrl(port), client: true })
    const path = base + '/registry/' + id + '/key'
    await post(path)
    const { key } = await post(path + '/reveal')
    return { id, call: (target, delegated) => send({ key, space, target, delegated }) }
  }
  const [a, b] = await Promise.all([register(ports[0], '文稿助手'), register(ports[1], '资料助手')])
  await Promise.all([a.call(b.id), b.call(a.id)])
  const records = base + '/invocations'
  const list = async () => (await page.request.get(records)).json()
  const initial = await list()
  assert.equal(initial.total, 6)
  assert.ok(initial.items.every((item) => item.status === 'OK'))
  console.log('双向目录、卡片、消息、流式产物及任务查询通过，正在恢复 Console')
  await compose('up', '-d', '--no-deps', '--build', '--wait', 'web')
  assert.equal(await compose('ps', '-q', 'api'), api)
  assert.equal(await compose('ps', '-q', 'gateway'), gateway)
  assert.deepEqual(await list(), initial)
  assert.equal((await fetch(baseURL + records)).status, 401)
  await page.goto('/workspace')
  await page.getByRole('button', { name: '调用记录', exact: true }).click({ timeout: 15000 })
  await expect(page.getByText('共 6 条')).toBeVisible()
  await expect(page.locator('tbody tr')).toHaveCount(6)
  await page.screenshot({ path: 'output/deploy/standalone.png', animations: 'disabled' })
  console.log('Console 已恢复，入口和 Server 保持运行，6 条记录一致，匿名访问受限')
  await verifyDownloads(page)
  if (process.argv.includes('--connector')) {
    const { verifySharing } = await import('./share.mjs')
    await verifySharing({ browser, page, baseURL, space, post, list, a, b })
  }
}

let browser
try {
  await compose('up', '-d', '--build', '--wait', 'gateway')
  browser = await chromium.launch()
  await verify(browser)
} finally {
  for (const { child, container } of peers) {
    child.stdin.end()
    await docker('rm', '-f', container).catch(() => {})
  }
  try {
    await compose('down', '--volumes')
    for (const suffix of ['', '-web', '-gateway']) {
      await docker('image', 'rm', project + suffix + ':private').catch(() => {})
    }
  } finally {
    await browser?.close()
  }
}
