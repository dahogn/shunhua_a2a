import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { terminal } from './process.js'
import { expect, test } from '@playwright/test'
import { signupWithRetry } from '../e2e/signup.js'
import { testServer } from '../e2e/test-server.js'

const headers = { 'X-Shunhua': 'web' }
const port = 5235
const origin = 'http://localhost:' + port

test('官方 SDK 模板登录、确认、重新绑定、切换空间和注销', async ({ playwright }) => {
  test.setTimeout(210000)
  const { baseURL, request, close } = await testServer(playwright, {
    PORT: '3397',
    GRPC_PORT: '5397',
  })
  const { Database } = await import(
    new URL('../../apps/api/dist/database.js', import.meta.url).href
  )
  const db = new Database()
  const profile = randomUUID()
  const password = randomUUID()
  const email = randomUUID() + '@example.test'
  const spaces = new Map<string, string>()
  const { cli, connect: start } = terminal(profile, password)
  const service = spawn(process.execPath, ['apps/web/public/starter/agent.mjs'], {
    windowsHide: true,
    env: {
      ...process.env,
      SHU_HOST: '127.0.0.1',
      SHU_PORT: String(port),
      SHU_KEY: '',
      SHU_ENDPOINT: '',
      SHU_INBOUND_TOKEN: undefined,
      SHU_ORIGIN: 'http://127.0.0.1:' + port,
      SHU_NAME: '待办清单助手',
    },
    stdio: 'ignore',
  })
  const exited = once(service, 'exit')
  let loggedIn = false
  try {
    const signup = await signupWithRetry(() =>
      request.post('/api/auth/sign-up/email', {
        headers,
        data: { email, password, name: '本机开发者' },
      }),
    )
    expect(signup.ok()).toBe(true)
    const { user } = await signup.json()
    const sessions = () => db.session.count({ where: { userId: user.id } })
    expect(await sessions()).toBe(1)
    for (const name of ['甲组', '乙组']) {
      const r = await request.post('/api/spaces', { headers, data: { name } })
      expect(r.ok()).toBe(true)
      spaces.set((await r.json()).id, name)
    }
    const [a, b] = spaces.keys()
    const registry = async (id: string) =>
      (await request.get('/api/spaces/' + id + '/registry')).json()
    await expect
      .poll(() =>
        fetch('http://127.0.0.1:' + port + '/.well-known/agent-card.json').then(
          (r) => r.ok,
          () => false,
        ),
      )
      .toBe(true)
    loggedIn = true
    const login = await cli(
      ['login', '--server', baseURL, '--email', email, '--password-stdin'],
      password + '\n1\n',
    )
    expect(login).toContain('当前空间 甲组 (' + a + ')')
    expect(await sessions()).toBe(2)
    const connect = ['connect', origin]
    const cancelled = await cli(connect, 'n\n')
    for (const item of [
      baseURL,
      a,
      '待办清单助手',
      origin + '/.well-known/agent-card.json',
      '127.0.0.1:' + port + '/rpc',
      '已取消',
    ])
      expect(cancelled).toContain(item)
    expect(await registry(a)).toEqual([])
    const bind = async (space: string) => {
      const process = start(origin)
      try {
        const id = await process.online()
        const current = await registry(space)
        expect(current).toMatchObject([{ id, health: { status: '正常' } }])
        return id
      } finally {
        await process.stop()
        await expect
          .poll(async () => (await registry(space))[0]?.health?.status, { timeout: 5000 })
          .toBe('离线')
      }
    }
    const first = await bind(a)
    expect(await bind(a)).toBe(first)
    expect(await registry(a)).toMatchObject([
      { id: first, name: '待办清单助手', managed: true, client: false },
    ])
    expect(await cli(['space', b])).toContain('当前空间 乙组')
    await cli(connect, 'n\n')
    expect(await registry(b)).toEqual([])
    const other = await bind(b)
    expect(other).not.toBe(first)
    await cli(['space', a])
    const last = start(origin)
    try {
      expect(await last.online()).toBe(first)
      await cli(['logout', '--forget-device'])
      loggedIn = false
      expect(await sessions()).toBe(1)
      // 不发业务或探测请求，仅心跳就应发现会话已注销并通知本机停止重连。
      await expect
        .poll(async () => (await registry(a))[0]?.health?.status, {
          timeout: 24000,
          intervals: [1000, 2000],
        })
        .toBe('离线')
      await expect(last.done(false)).resolves.toMatch(/授权|权限/)
    } finally {
      await last.stop()
    }
    expect(await cli(connect, 'y\n', false)).toContain('shunhua login')
  } finally {
    service.kill()
    await exited
    try {
      if (loggedIn) await cli(['logout', '--forget-device'])
    } finally {
      try {
        for (const [id, name] of spaces)
          expect(
            (await request.delete('/api/spaces/' + id, { headers, data: { name } })).ok(),
          ).toBe(true)
      } finally {
        await db.$disconnect()
        await close()
      }
    }
  }
})
