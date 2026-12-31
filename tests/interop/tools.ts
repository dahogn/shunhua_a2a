import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect } from '@playwright/test'

export const origin = 'http://127.0.0.1:5253'
export const cardPath = '.well-known/agent-card.json'
const run = promisify(execFile)
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }

export async function pythonAgent(target: string, key: string, token: string) {
  const child = spawn(
    process.env.SHUNHUA_TEST_PYTHON || 'python',
    ['-I', '-u', 'tests/interop/agent.py'],
    {
      windowsHide: true,
      stdio: 'ignore',
      env: { ...env, SHU_TARGET: target, SHU_KEY: key, SHU_INBOUND_TOKEN: token },
    },
  )
  const exit = once(child, 'exit').catch(() => undefined)
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exit
  }
  try {
    await expect
      .poll(
        async () => {
          if (!child.pid || child.exitCode !== null)
            throw Error('Python 服务启动失败，请核对解释器和依赖')
          return fetch(origin + '/' + cardPath, {
            redirect: 'error',
            signal: AbortSignal.timeout(1200),
          }).then(
            (r) => r.status,
            () => 0,
          )
        },
        { timeout: 60000 },
      )
      .toBe(200)
    return stop
  } catch (error) {
    await stop()
    throw error
  }
}

// v0.5.0 会向上搜索 .env 及读取用户配置。固定空配置和隔离目录，凭证只交给目标子进程。
export async function a2aCli(token: string) {
  const cwd = await mkdtemp(join(tmpdir(), 'shunhua-a2a-'))
  const close = () => rm(cwd, { recursive: true, force: true })
  const config = join(cwd, '.env')
  const invoke = async (...args: string[]) => {
    const { stdout, stderr } = await run(
      process.env.SHUNHUA_TEST_A2A || 'a2a',
      ['--config', config, ...args],
      {
        cwd,
        windowsHide: true,
        timeout: 70000,
        maxBuffer: 1024 * 1024,
        env: {
          ...env,
          HOME: cwd,
          USERPROFILE: cwd,
          APPDATA: cwd,
          LOCALAPPDATA: cwd,
          XDG_CONFIG_HOME: cwd,
          XDG_CACHE_HOME: cwd,
          A2ACLI_AUTH: 'Bearer ' + token,
        },
      },
    ).catch((e: { code: unknown; stdout?: string }) => {
      const reason =
        e.stdout?.match(/"a2aCode"\s*:\s*"([A-Z_]+)"/)?.[1] ??
        e.stdout?.match(/A2ACLI_ERR_[A-Z_]+/)?.[0] ??
        e.code
      throw Error('官方 CLI ' + args.join(' ') + ' 失败，' + reason)
    })
    if (stdout.includes(token) || stderr.includes(token)) throw Error('CLI 输出包含测试凭证')
    return stdout.trim()
  }
  try {
    await writeFile(config, '', 'utf8')
    expect(await invoke('--version')).toMatch(/\bv0\.5\.0\b/)
    return {
      close,
      async call(...args: string[]) {
        const output = await invoke('-o', 'jsonl', '--a2a-version', '1.0', ...args)
        return output.split(/\r?\n/).map((line) => JSON.parse(line))
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}
