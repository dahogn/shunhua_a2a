/* global console, Buffer */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { setDefaultCACertificates } from 'node:tls'
import { parseEnv } from 'node:util'
import { expect } from '@playwright/test'
import { verifyRecovery } from './verify-recovery.mjs'

const source = 'shunhua-restore-' + randomBytes(6).toString('hex')
const restored = source + '-copy'
const work = await mkdtemp(join(tmpdir(), source + '-'))
const envFile = join(work, '.env')
const site = 'https://localhost:54430'
const grpc = 'https://localhost:54431'
const edge = source + '-edge'
const pki = source + '-pki'
const env = { ...process.env }
for (const name of Object.keys(env)) {
  if (
    /^(COMPOSE_|BETTER_AUTH_|SHUNHUA_|TRUSTED_|GATEWAY_|API_KEY_MASTER|POSTGRES_|GRPC_)/i.test(name)
  )
    delete env[name]
}

// 只对本次临时项目执行 Compose。备份为字节流，原始命令输出不进入日志。
async function run(binary, args, { cwd = work, vars, input } = {}) {
  const child = spawn(binary, args, { cwd, env: { ...env, ...vars }, windowsHide: true })
  const chunks = []
  let error = ''
  child.stdout.on('data', (chunk) => chunks.push(chunk))
  child.stderr.on('data', (chunk) => {
    error = (error + chunk.toString()).slice(-3000)
  })
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  return new Promise((ok, fail) => {
    child.once('error', fail)
    child.once('close', (code) => {
      if (code === 0) return ok(Buffer.concat(chunks))
      const hint = error
        .split(/\r?\n/)
        .filter((line) => /error|failed|已有|not found|exited|unhealthy/i.test(line))
        .slice(-3)
        .join(' ')
        .replace(/[a-zA-Z0-9_=-]{32,}/g, '***')
      fail(Error(binary + ' ' + args[0] + ' failed (' + code + ') ' + hint))
    })
  })
}
const docker = async (...args) => (await run('docker', args)).toString().trim()
const compose = (project, ...args) => [
  'compose',
  '-p',
  project,
  '-f',
  'compose.private.yaml',
  ...args,
]
const sql = (project, query) =>
  docker(...compose(project, 'exec', '-T', 'db', 'psql', '-U', 'shunhua', '-Atc', query))
const imageSuffixes = ['', '-starter', '-gateway', '-web']

async function cleanCheckout() {
  // 从当前工作树验证构建输入，包含尚未暂存的文档和插图，跳过已删除和被忽略的产物。
  const paths = await run(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'apps',
      'connector',
      'packages',
      'docs',
      'deploy',
      'compose.yaml',
      'compose.private.yaml',
      'lab/compose.yaml',
      '.dockerignore',
      'Dockerfile',
      'pnpm-workspace.yaml',
      'pnpm-lock.yaml',
      'package.json',
      'tsconfig.base.json',
    ],
    { cwd: process.cwd() },
  )
  for (const file of paths.toString().split('\0').filter(Boolean)) {
    assert.doesNotMatch(file, /(^|\/)(\.env|\.\.\/|node_modules\/)|\.(pem|key|p12|pfx|dump)$/i)
    if (!existsSync(file)) continue
    assert.ok((await lstat(file)).isFile(), '构建输入必须是普通文件')
    const dest = join(work, file)
    await mkdir(dirname(dest), { recursive: true })
    await copyFile(file, dest)
  }
  await run(process.execPath, ['deploy/init.mjs', '--up', '--starter'], {
    vars: {
      COMPOSE_PROJECT_NAME: source,
      SHUNHUA_WEB_PORT: '4184',
      SHUNHUA_GRPC_PORT: '50424',
      SHUNHUA_DB_PORT: '55424',
      BETTER_AUTH_URL: site,
      GRPC_PUBLIC_URL: grpc,
    },
  })
  const fresh = await readFile(envFile, 'utf8')
  const sample = parseEnv(await readFile('.env.example', 'utf8'))
  const config = parseEnv(fresh)
  assert.deepEqual(Object.keys(sample).sort(), Object.keys(config).sort())
  for (const key of ['BETTER_AUTH_SECRET', 'API_KEY_MASTER', 'POSTGRES_PASSWORD']) {
    assert.ok(sample[key] === '' && config[key].length === 64, key)
  }
  await assert.rejects(run(process.execPath, ['deploy/init.mjs', '--up']), /已有 .env/)
  assert.ok((await readFile(envFile, 'utf8')) === fresh)
  await writeFile(
    envFile,
    fresh
      .replace(/^BETTER_AUTH_URL=.*$/m, 'BETTER_AUTH_URL=' + site)
      .replace(/^GRPC_PUBLIC_URL=.*$/m, 'GRPC_PUBLIC_URL=' + grpc),
  )
  console.log('全新目录一键部署和重复初始化保护通过')
}

async function startEdge(project) {
  await docker(
    'run',
    '-d',
    '--rm',
    '--name',
    edge,
    '--network',
    project + '_default',
    '-v',
    pki + ':/data',
    '--mount',
    'type=bind,source=' +
      join(work, 'deploy/Edge.Caddyfile') +
      ',target=/etc/caddy/Caddyfile,readonly',
    '-p',
    '127.0.0.1:54430:54430',
    '-p',
    '127.0.0.1:54431:54431',
    '-e',
    'SHUNHUA_SITE=' + site,
    '-e',
    'SHUNHUA_GRPC_SITE=' + grpc,
    '-e',
    'SHUNHUA_HTTP_UPSTREAM=gateway:4173',
    '-e',
    'SHUNHUA_GRPC_UPSTREAM=api:50052',
    'caddy:2-alpine',
  )
  return docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', edge)
}
async function trustProxy(ip) {
  assert.match(ip, /^\d+(\.\d+){3}$/)
  const config = await readFile(envFile, 'utf8')
  await writeFile(
    envFile,
    config.replace(/^SHUNHUA_TRUSTED_PROXIES=.*$/m, 'SHUNHUA_TRUSTED_PROXIES=' + ip + '/32'),
  )
}

async function transfer() {
  // 停止入口和写入者，保留原项目数据卷，模拟在第二个全新部署中恢复。
  await docker('rm', '-f', edge)
  await docker(...compose(source, 'stop', 'gateway', 'api'))
  const backup = await run(
    'docker',
    compose(source, 'exec', '-T', 'db', 'pg_dump', '-U', 'shunhua', '-d', 'shunhua', '-Fc'),
  )
  assert.equal(backup.toString('ascii', 0, 5), 'PGDMP')
  const config = await readFile(envFile)
  await docker(...compose(source, 'stop'))
  const starter = await docker(...compose(source, 'ps', '-aq', 'starter'))
  assert.equal(await docker('inspect', '-f', '{{.State.ExitCode}}', starter), '0')
  // 模拟遗失配置。只留下命名卷，验证初始化无法隐式重置密钥。
  await docker(...compose(source, 'down'))
  await rm(envFile)
  try {
    await assert.rejects(
      run(process.execPath, ['deploy/init.mjs', '--up'], {
        vars: { COMPOSE_PROJECT_NAME: source },
      }),
      /已有同名/,
    )
  } finally {
    await writeFile(envFile, config, { mode: 0o600 })
  }
  for (const suffix of imageSuffixes) {
    await docker('tag', source + suffix + ':private', restored + suffix + ':private')
  }
  await docker(...compose(restored, 'up', '-d', '--wait', 'db'))
  assert.equal(await sql(restored, "SELECT count(*) FROM pg_tables WHERE schemaname='public'"), '0')
  await run(
    'docker',
    compose(
      restored,
      'exec',
      '-T',
      'db',
      'pg_restore',
      '-U',
      'shunhua',
      '-d',
      'shunhua',
      '--exit-on-error',
      '--single-transaction',
    ),
    { input: backup },
  )
  await trustProxy(await startEdge(restored))
  await docker(...compose(restored, 'up', '-d', '--no-build', '--wait'))
  console.log('独立项目在空库中恢复数据库和原配置，原卷保留')
}

const cleanup = new AsyncDisposableStack()
cleanup.defer(() => rm(work, { recursive: true, force: true }))
for (const project of [source, restored]) {
  cleanup.defer(async () => {
    await docker(...compose(project, 'down', '--volumes')).catch(() => {})
    for (const suffix of imageSuffixes)
      await docker('image', 'rm', project + suffix + ':private').catch(() => {})
    assert.equal(
      await docker('volume', 'ls', '-q', '--filter', 'label=com.docker.compose.project=' + project),
      '',
    )
  })
}
cleanup.defer(async () => {
  await docker('rm', '-f', edge).catch(() => {})
  await docker('volume', 'rm', pki).catch(() => {})
})
try {
  await cleanCheckout()
  const ip = await startEdge(source)
  const ca = join(work, 'test-root.crt')
  await expect
    .poll(
      async () =>
        docker('cp', edge + ':/data/caddy/pki/authorities/local/root.crt', ca).then(
          () => true,
          () => false,
        ),
      { timeout: 15000 },
    )
    .toBe(true)
  const root = await readFile(ca, 'utf8')
  setDefaultCACertificates([root])
  process.env.SHUNHUA_CA_FILE = ca
  await verifyRecovery({
    site,
    grpc,
    root,
    ip,
    transfer,
    loginIP: () =>
      sql(
        source,
        'SELECT "ipAddress" FROM "LoginLog" WHERE success ORDER BY "createdAt" DESC LIMIT 1',
      ),
    // 从受信入口自己的网络命名空间发起，验证从右向左取首个非代理地址。
    forwarded: async (login) => {
      await run(
        'docker',
        [
          'run',
          '--rm',
          '-i',
          '--network',
          'container:' + edge,
          source + ':private',
          'node',
          '--input-type=module',
          '-e',
          `
        import { text } from 'node:stream/consumers'
        const response = await fetch('http://gateway:4173/api/auth/sign-in/email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json', 'X-Shunhua': 'web',
            'Origin': '${site}', 'X-Forwarded-For': '203.0.113.54, 192.0.2.31, ${ip}',
          },
          body: await text(process.stdin),
        })
        if (!response.ok) process.exit(1)
      `,
        ],
        { input: JSON.stringify(login) },
      )
    },
    trust: async () => {
      await trustProxy(ip)
      await docker(...compose(source, 'up', '-d', '--no-deps', '--no-build', '--wait', 'gateway'))
    },
  })
} finally {
  await cleanup.disposeAsync()
}
