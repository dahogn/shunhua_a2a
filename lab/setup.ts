import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parseEnv } from 'node:util'
import { folder, names, cardUrl, origin, roles } from './roles.ts'
import { login } from './platform.ts'

const secret = () => randomBytes(32).toString('base64url')
function save(path: string, content: string) {
  if (existsSync(path) && readFileSync(path, 'utf8') === content) return false
  writeFileSync(path, content, { mode: 0o600 })
  return true
}
function compose(...args: string[]) {
  execFileSync('docker', ['compose', '--profile', 'lab', ...args], { stdio: 'inherit' })
}

const env = parseEnv(readFileSync('.env', 'utf8'))
const apiKey = env.DEEPSEEK_API_KEY || env.Deepseek_key
if (!apiKey) throw new Error('请在根目录 .env 中配置 DEEPSEEK_API_KEY')
mkdirSync(folder, { recursive: true, mode: 0o700 })
mkdirSync('apps/api/.env.keys', { recursive: true, mode: 0o700 })
if (!existsSync(folder + '/password')) save(folder + '/password', secret())
save(folder + '/model', JSON.stringify({ apiKey, model: env.DEEPSEEK_MODEL || 'deepseek-flash' }))
for (const role of names) mkdirSync(folder + '/' + role, { recursive: true, mode: 0o700 })

const config = 'apps/api/.env.keys/agents.env'
const policy =
  [
    'TRUSTED_AGENT_CARD_URLS=' + names.map(cardUrl).join(','),
    'TRUSTED_AGENT_RPC_URLS=' + names.map((n) => origin(n) + '/rpc').join(','),
    'TRUSTED_AGENT_LOOPBACK_HOSTS=' + names.map((n) => 'lab-' + n).join(','),
  ].join('\n') + '\n'
save(config, policy)
if (!process.argv.includes('--init-only')) compose('build', 'api', 'lab-report')
compose('up', '-d', '--wait', '--wait-timeout', '150')
const api = await login('http://127.0.0.1:8080', true)
const { memberships } = await api('me')
const space =
  memberships.find(
    (m: { role: string; space: { name: string } }) =>
      m.role === 'OWNER' && m.space.name === 'Research Lab',
  )?.space ?? (await api('spaces', { name: 'Research Lab' }))
type Entry = {
  id: string
  cardUrl: string
  client: boolean
  managed: boolean
  canReveal: boolean
  keyPrefix: string
  disabled: boolean
}
const registry = 'spaces/' + space.id + '/registry'
const owned: Entry[] = await api(registry)
const identities: { file: string; id: string; key: string; token: string }[] = []
for (const role of names) {
  const url = cardUrl(role)
  const previous = owned.find((a) => a.cardUrl === url)
  if (
    previous &&
    (!previous.managed ||
      previous.disabled ||
      !previous.client ||
      !previous.keyPrefix ||
      !previous.canReveal)
  )
    throw new Error(roles[role].name + ' 请由空间负责人核对接管、停用及密钥状态')
  const file = folder + '/' + role + '/config'
  const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  const token = previous && saved?.id === previous.id ? saved.token : secret()
  const upstream = { mode: 'bearer', url: origin(role) + '/rpc', token }
  const { id } = previous ?? (await api(registry, { cardUrl: url, upstream, client: true }))
  const path = registry + '/' + id
  if (previous) await api(path + '/sync', { upstream })
  else await api(path + '/key', { ttlSeconds: null })
  const { key } = await api(path + '/key/reveal', {})
  identities.push({ file, id, key, token })
}
// 测试空间允许同时接入其他服务。只有本次安装的实例可以自动接收实验材料。
const peers = identities.map(({ id }) => id)
for (const { file, id, key, token } of identities) {
  save(file, JSON.stringify({ id, key, space: space.id, token, peers }))
}
console.log('Research Lab · http://127.0.0.1:8080 · 登录密码文件 ' + folder + '/password')
