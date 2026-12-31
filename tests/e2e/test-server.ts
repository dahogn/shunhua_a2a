import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { expect, type PlaywrightWorkerArgs } from '@playwright/test'

// 独立进程使用单独的入口和策略，不缩短其他测试或开发服务的时限。
export async function testServer(
  playwright: PlaywrightWorkerArgs['playwright'],
  env: Record<string, string>,
) {
  const port = env.PORT ?? '3396'
  const grpc = env.GRPC_PORT ?? '5396'
  const baseURL = 'http://127.0.0.1:' + port
  const request = await playwright.request.newContext({ baseURL })
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../../apps/api/dist/main.js', import.meta.url))],
    {
      env: {
        ...process.env,
        ...env,
        HOST: '127.0.0.1',
        PORT: port,
        GRPC_PORT: grpc,
        GRPC_PUBLIC_URL: 'http://127.0.0.1:' + grpc,
        BETTER_AUTH_URL: baseURL,
      },
      stdio: 'ignore',
      windowsHide: true,
    },
  )
  const exit = once(child, 'exit')
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exit
    await request.dispose()
  }
  try {
    await expect
      .poll(
        async () => {
          if (child.exitCode !== null) throw new Error('隔离测试 Server 启动失败')
          return request.get('/api/health', { timeout: 1500 }).then(
            (r) => r.ok(),
            () => false,
          )
        },
        { timeout: 20000 },
      )
      .toBe(true)
    return { baseURL, request, close, pid: child.pid! }
  } catch (error) {
    await close()
    throw error
  }
}
