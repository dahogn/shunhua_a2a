import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

export const revokedKey = () => ({
  keyHash: null,
  keyPrefix: null,
  keyCipher: null,
  keyCreatedAt: null,
  keyUsedAt: null,
  keyExpiresAt: null,
  keyRevokedAt: new Date(),
})

function masterKey() {
  const configured = process.env.API_KEY_MASTER
  if (configured) {
    if (!/^[a-f0-9]{64}$/i.test(configured))
      throw new Error('API_KEY_MASTER 需要 64 位十六进制字符串')
    return Buffer.from(configured, 'hex')
  }
  const dir = new URL('../.env.keys/', import.meta.url)
  const path = new URL('master', dir)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
  }
  const key = readFileSync(path)
  if (key.length !== 32) throw new Error('密钥存储配置无效')
  return key
}

const master = masterKey()
export const digest = (key: string) => createHash('sha256').update(key).digest('hex')

type KeyKind = 'user' | 'agent' | 'upstream' | 'smtp' | 'invocation'

export function upstreamScope(
  id: string,
  rpc: string,
  access: { cardAuthenticated: boolean; cardUrl: string | null; extendedUrl: string | null },
) {
  const { cardAuthenticated, cardUrl, extendedUrl } = access
  const cards =
    cardAuthenticated || extendedUrl
      ? '\n' + JSON.stringify([cardAuthenticated ? cardUrl : null, extendedUrl])
      : ''
  return id + ':' + rpc + cards
}

export function sealKey(kind: KeyKind, id: string, key: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', master, iv)
  cipher.setAAD(Buffer.from(kind + ':' + id))
  const encrypted = Buffer.concat([cipher.update(key), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')
}

export function issue(kind: 'user' | 'agent', id: string, ttlSeconds: number | null = 90 * 86400) {
  const prefix = 'shu_' + kind + '_'
  const key = prefix + randomBytes(32).toString('base64url')
  const keyCreatedAt = new Date()
  return {
    keyCipher: sealKey(kind, id, key),
    keyHash: digest(key),
    keyPrefix: key.slice(0, prefix.length + 8),
    keyCreatedAt,
    keyExpiresAt: ttlSeconds === null ? null : new Date(keyCreatedAt.getTime() + ttlSeconds * 1000),
    keyRevokedAt: null,
    keyUsedAt: null,
  }
}

export function openKey(kind: KeyKind, id: string, encrypted: string) {
  const data = Buffer.from(encrypted, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', master, data.subarray(0, 12))
  cipher.setAAD(Buffer.from(kind + ':' + id))
  cipher.setAuthTag(data.subarray(12, 28))
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8')
}
