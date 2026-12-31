import { execFile, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { curlSend, nodeSend } from './gateway-commands'
import { textExamples } from './playground/draft'

const card = {
  name: '清单助手',
  version: '1',
  description: '归纳任务',
  skills: [],
  supportedInterfaces: [],
  capabilities: {},
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
}
const skill = { id: 's', name: '归纳', description: '归纳', tags: [] }

test('发送示例与试用按同一技能匹配，跳过结构化示例与文件输入', () => {
  const image = { ...skill, inputModes: ['image/*'], examples: ['上传图片'] }
  expect(textExamples({ ...card, skills: [image] }, [])).toEqual([])
  expect(textExamples(card, [])[0].part).toEqual({ text: '你好', mediaType: 'text/plain' })
  const mixed = {
    ...skill,
    id: 'mixed',
    inputModes: ['application/json', 'text/markdown'],
    examples: ['{"items":[]}', '核对订单；联系仓库', '其他示例'],
  }
  const other = { ...skill, id: 'delegate', name: '委托下游', examples: ['核对订单；联系仓库'] }
  expect(textExamples({ ...card, skills: [image, mixed, other] }, [])).toEqual([
    {
      skillId: 'mixed',
      label: '归纳 · 2',
      part: { text: '核对订单；联系仓库', mediaType: 'text/markdown' },
    },
    { skillId: 'mixed', label: '归纳 · 3', part: { text: '其他示例', mediaType: 'text/markdown' } },
    {
      skillId: 'delegate',
      label: '委托下游',
      part: { text: '核对订单；联系仓库', mediaType: 'text/plain' },
    },
  ])
})

const run = promisify(execFile)
const windows = process.platform === 'win32'
const bash = windows
  ? resolve(
      execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(),
      '../../../usr/bin/bash.exe',
    )
  : 'bash'

test('直接运行 Node 和 cURL 命令，样例只作为数据发送，每次生成独立消息且不跟随重定向', async () => {
  const part = {
    text: '核对订单 \' ; echo unsafe; # " `echo unsafe` $(echo unsafe) $SHU_KEY\n\\u0027 \u2019 % + & 你好',
    mediaType: 'text/plain',
  }
  const options = {
    windowsHide: true,
    timeout: 10000,
    env: {
      // Windows 上用系统自带的 curl，独立验证 Git Bash 生成的标准输入。
      PATH: windows
        ? resolve(process.env.SystemRoot!, 'System32') + ';' + process.env.PATH
        : process.env.PATH,
      PATHEXT: process.env.PATHEXT,
      LANG: 'en_US.UTF-8',
      SystemRoot: process.env.SystemRoot,
      SHU_KEY: 'fixture',
    },
  }
  const requests: unknown[] = []
  const ids: string[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req.setEncoding('utf8')) raw += chunk
    const body = JSON.parse(raw || '{}')
    requests.push({
      url: req.url,
      authenticated: req.headers.authorization === 'Bearer fixture',
      version: req.headers['a2a-version'],
      body,
    })
    ids.push(body.params?.message?.messageId)
    if (req.url === '/redirect') res.writeHead(307, { Location: '/unexpected' })
    res.end('{"result":{"message":{"parts":[{"text":"completed"}]}}}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  try {
    const node = nodeSend(part, base + '/node')
    const curl = curlSend(part, base + '/curl')
    const commands = [node, node, curl, curl, curlSend(part, base + '/redirect')]
    const script = run(bash, ['--noprofile', '--norc', '-es'], options)
    script.child.stdin?.end(commands.join('\n') + '\n')
    expect((await script).stdout.match(/"text": "completed"/g)).toHaveLength(2)
    if (windows) {
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', node], options)
    }
    await expect(
      run(bash, ['--noprofile', '--norc', '-ec', nodeSend(part, base + '/redirect')], options),
    ).rejects.toThrow()
    expect(requests).toHaveLength(windows ? 7 : 6)
    for (const request of requests) {
      expect(request).toMatchObject({
        url: expect.stringMatching(/^\/(node|curl|redirect)$/),
        authenticated: true,
        version: '1.0',
        body: {
          method: 'SendMessage',
          jsonrpc: '2.0',
          params: {
            message: { messageId: expect.stringMatching(/.+/), role: 'ROLE_USER', parts: [part] },
          },
        },
      })
    }
    expect(new Set(ids).size).toBe(ids.length)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}, 30000)
