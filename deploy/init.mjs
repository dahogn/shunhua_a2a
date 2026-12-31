import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { URL } from 'node:url'
import { parseArgs } from 'node:util'

const {
  values: { starter, up },
} = parseArgs({ options: { starter: { type: 'boolean' }, up: { type: 'boolean' } } })

const root = new URL('../', import.meta.url)
const english = process.env.SHU_LANG === 'en'
const existingConfig = english
  ? 'Found an existing .env file. Its contents are unchanged.'
  : '已有 .env，已保留原配置。'
if (existsSync(new URL('apps/api/.env.keys/', root))) {
  throw new Error(
    english
      ? 'An API key directory already exists. Initialize a fresh checkout or restore the original configuration for this deployment.'
      : '发现已有 API 密钥目录。请在全新检出目录初始化，已有部署请恢复原配置。',
  )
}

const project = process.env.COMPOSE_PROJECT_NAME || 'shunhua-private'
if (!/^[a-z0-9][a-z0-9_-]*$/.test(project))
  throw new Error(english ? 'Check COMPOSE_PROJECT_NAME.' : '请核对 COMPOSE_PROJECT_NAME')
const port = (name, fallback) => {
  const value = process.env[name] || fallback
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 65535)
    throw new Error(english ? 'Set ' + name + ' to a port from 1 to 65535.' : '请核对 ' + name)
  return name + '=' + value
}

const secret = () => randomBytes(32).toString('hex')
const config = [
  'COMPOSE_FILE=compose.private.yaml',
  'COMPOSE_PROJECT_NAME=' + project,
  ...(starter ? ['COMPOSE_PROFILES=starter'] : []),
  ...(starter && english ? ['SHU_LANG=en'] : []),
  port('SHUNHUA_WEB_PORT', '8080'),
  port('SHUNHUA_GRPC_PORT', '50052'),
  port('SHUNHUA_DB_PORT', '55432'),
  'BETTER_AUTH_URL=http://127.0.0.1:${SHUNHUA_WEB_PORT}',
  'GRPC_PUBLIC_URL=http://127.0.0.1:${SHUNHUA_GRPC_PORT}',
  'BETTER_AUTH_SECRET=' + secret(),
  'API_KEY_MASTER=' + secret(),
  'POSTGRES_PASSWORD=' + secret(),
  'TRUSTED_AGENT_CARD_URLS=' + (starter ? 'http://starter:4400/.well-known/agent-card.json' : ''),
  'TRUSTED_AGENT_RPC_URLS=' + (starter ? 'http://starter:4400/rpc' : ''),
  'TRUSTED_OAUTH_TOKEN_URLS=',
  'TRUSTED_SMTP_SERVERS=',
  'SHUNHUA_TRUSTED_PROXIES=',
  '',
]

const run = (args, stdio = 'pipe') =>
  execFileSync('docker', args, { cwd: root, windowsHide: true, encoding: 'utf8', stdio })
if (up) {
  if (existsSync(new URL('.env', root))) throw new Error(existingConfig)
  for (const name of ['BETTER_AUTH_SECRET', 'API_KEY_MASTER', 'POSTGRES_PASSWORD']) {
    if (process.env[name] !== undefined)
      throw new Error(
        english
          ? 'Unset ' + name + ' before starting so it does not override the new configuration.'
          : '请先清除会覆盖新配置的环境变量 ' + name,
      )
  }
  run(['compose', 'version'])
  const containers = run(['ps', '-aq', '--filter', 'label=com.docker.compose.project=' + project])
  const volumes = run(['volume', 'ls', '--format', '{{.Name}}']).split(/\r?\n/)
  if (containers.trim() || volumes.includes(project + '_data')) {
    throw new Error(
      english
        ? 'Containers or a database volume already exist for this project. Restore its original configuration or choose another COMPOSE_PROJECT_NAME for a separate site.'
        : '已有同名项目容器或数据库卷，请恢复原配置。部署独立站点请另设 COMPOSE_PROJECT_NAME。',
    )
  }
}

try {
  writeFileSync(new URL('.env', root), config.join('\n'), { flag: 'wx', mode: 0o600 })
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  throw new Error(existingConfig, { cause: error })
}

if (up) {
  run(['compose', '-f', 'compose.private.yaml', 'up', '-d', '--build', '--wait'], 'inherit')
  process.stdout.write(
    english
      ? 'Deployment ready. Follow the installation guide to set up the first administrator. Back up .env and the database securely.\n'
      : '部署已就绪，请按 README 设置首位管理员。请妥善备份 .env 与数据库。\n',
  )
}
