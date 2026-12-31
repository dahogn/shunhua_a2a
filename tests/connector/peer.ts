import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { expect, type APIRequestContext } from '@playwright/test'
import { signupWithRetry } from '../e2e/signup.ts'
import { terminal } from './process.ts'

export const proxy = 'http://127.0.0.1:5240'
const source = 'http://127.0.0.1:5238'

// 共享流程用于本机进程和隔离部署。开发者加入同事的空间，登录后只执行一次 connect。
export async function share(
  local: APIRequestContext,
  baseURL: string,
  space: string,
  target: string,
  invite: (email: string) => Promise<string>,
) {
  const email = randomUUID() + '@example.test'
  const password = randomUUID()
  const proxyToken = 'shp_' + randomBytes(32).toString('base64url')
  const { cli, connect } = terminal(randomUUID(), password, proxyToken)
  const headers = { 'X-Shunhua': 'web' }
  const signup = await signupWithRetry(() =>
    local.post('/api/auth/sign-up/email', {
      headers,
      data: { name: '本地开发者', email, password },
    }),
  )
  expect(signup.ok()).toBe(true)
  const id = await invite(email)
  expect(
    (await local.post('/api/spaces/' + space + '/invitations/' + id + '/accept', { headers })).ok(),
  ).toBe(true)
  const program = spawn(process.execPath, ['tests/connector/local-agent.ts'], {
    windowsHide: true,
    stdio: 'ignore',
    env: {
      LOCAL_TARGET: proxy + '/spaces/' + space + '/agents/' + target + '/',
      SHUNHUA_PROXY_TOKEN: proxyToken,
    },
  })
  const exited = once(program, 'exit')
  let link: ReturnType<typeof connect> | undefined
  let loggedIn = false
  const stop = async () => {
    await link?.stop()
    program.kill()
    await exited
    if (loggedIn) await cli(['logout', '--forget-device'])
  }
  try {
    await cli(
      ['login', '--server', baseURL, '--email', email, '--password-stdin', '--space', space],
      password + '\n',
    )
    loggedIn = true
    await expect
      .poll(
        async () => {
          if (program.exitCode !== null) throw new Error('本机测试 Agent 已退出')
          return fetch(source + '/.well-known/agent-card.json').then(
            (r) => r.status,
            () => 0,
          )
        },
        { timeout: 14000 },
      )
      .toBe(200)
    link = connect(source, '--client', '5240')
    return { id: await link.online(), link, proxyToken, stop }
  } catch (error) {
    await stop()
    throw error
  }
}
