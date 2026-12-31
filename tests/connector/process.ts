import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { expect } from '@playwright/test'

const binary =
  process.env.SHUNHUA_TEST_BINARY ||
  resolve('tmp', process.platform === 'win32' ? 'shunhua.exe' : 'shunhua')

export function terminal(
  profile: string,
  password: string,
  localToken?: string,
  language: 'zh-CN' | 'en' = 'zh-CN',
  serviceToken?: string,
) {
  const onlineLabel = language === 'en' ? 'Service online' : '服务已上线'
  function run(args: string[], input = '', persistent = false) {
    const child = spawn(binary, args, {
      windowsHide: true,
      timeout: persistent ? 0 : 85000,
      env: {
        ...process.env,
        SHUNHUA_LANG: language,
        SHUNHUA_PROFILE: profile,
        SHUNHUA_PROXY_TOKEN: localToken,
        LOCAL_AGENT_TOKEN: args.includes('--auth') ? serviceToken : undefined,
      },
    })
    let output = ''
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding('utf8').on('data', (s) => {
        output += s
      })
    const safe = () => {
      if (
        output.includes(password) ||
        (serviceToken && output.includes(serviceToken)) ||
        /sh[cpt]_|shu_(user|agent)_|session_token|cookie|bearer |authorization/i.test(output)
      )
        throw new Error('终端出现敏感信息')
      return output
    }
    const closed = once(child, 'close')
    child.stdin.end(input)
    return {
      read: safe,
      async done(success = true) {
        const [code] = await closed
        expect(code, safe()).toBe(success ? 0 : 1)
        return safe()
      },
      async online(times = 1) {
        await expect
          .poll(
            () => {
              if (child.exitCode !== null) throw new Error(safe())
              return safe().split(onlineLabel).length - 1
            },
            { timeout: 24000, intervals: [100, 300, 500] },
          )
          .toBeGreaterThanOrEqual(times)
        const id = new RegExp(onlineLabel + ' ([\\da-f-]{36})').exec(safe())?.[1]
        if (!id) throw new Error(safe())
        return id
      },
      async stop() {
        if (child.exitCode === null && child.signalCode === null) child.kill()
        await closed
        safe()
      },
    }
  }
  return {
    cli: (args: string[], input = '', success = true) => run(args, input).done(success),
    connect: (origin: string, ...options: string[]) =>
      run(['connect', ...options, origin], 'y\n', true),
  }
}
