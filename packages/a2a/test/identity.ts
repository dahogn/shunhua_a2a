import { execFileSync } from 'node:child_process'
import { isIP } from 'node:net'

// 测试证书和私钥只在内存中存在。
export function identity(name: string) {
  const output = execFileSync(
    'openssl',
    [
      'req',
      '-config',
      '-',
      '-new',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-keyout',
      '-',
      '-out',
      '-',
      '-subj',
      '/CN=' + name,
      '-addext',
      'subjectAltName=' + (isIP(name) ? 'IP:' : 'DNS:') + name,
      '-days',
      '1',
    ],
    {
      input: '[ req ]\ndistinguished_name=dn\n[ dn ]\n',
      encoding: 'utf8',
      windowsHide: true,
      stdio: 'pipe',
    },
  )
  const split = output.indexOf('-----BEGIN CERTIFICATE-----')
  return { key: output.slice(0, split), cert: output.slice(split) }
}
