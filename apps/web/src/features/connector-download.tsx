import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import Bowser from 'bowser'
import { useT } from '@/i18n'
import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { SelectField, SelectItem } from '@/components/ui/select'

const base = '/downloads/connector'
const targets = new Map([
  ['windows-amd64', 'Windows · x64'],
  ['windows-arm64', 'Windows · ARM64'],
  ['darwin-arm64', 'macOS · Apple Silicon'],
  ['darwin-amd64', 'macOS · Intel'],
  ['linux-amd64', 'Linux · x64'],
  ['linux-arm64', 'Linux · ARM64'],
])

async function detectTarget() {
  const browser = navigator as Navigator & {
    userAgentData?: {
      getHighEntropyValues?: (keys: string[]) => Promise<{ architecture?: string }>
    }
  }
  const os = Bowser.parse(browser.userAgent).os.name
  const system = os === 'macOS' ? 'darwin' : os?.toLowerCase()
  const hints = await browser.userAgentData
    ?.getHighEntropyValues?.(['architecture'])
    .catch(() => null)
  const arm = hints?.architecture
    ? hints.architecture === 'arm'
    : /arm64|aarch64/i.test(browser.userAgent)
  const target = system + (arm ? '-arm64' : '-amd64')
  return targets.has(target) ? target : ''
}

async function packages() {
  const response = await fetch(base + '/index.json', { cache: 'no-cache' })
  if (!response.ok) throw new Error('Connector index unavailable')
  const { version, sha256 } = (await response.json()) as {
    version: string
    sha256: Record<string, string>
  }
  if (
    typeof version !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,63}$/.test(version) ||
    [...targets.keys()].some((target) => !/^[a-f0-9]{64}$/.test(sha256?.[target]))
  )
    throw new Error('Invalid Connector index')
  return { version, sha256, detected: await detectTarget() }
}

export function ConnectorDownload() {
  const t = useT()
  const [chosen, choose] = useState<string>()
  const { data, isPending, refetch } = useQuery({
    queryKey: ['connector-download'],
    queryFn: packages,
    retry: false,
  })
  if (isPending) return <p role="status">{t('正在加载')}</p>
  if (!data)
    return (
      <div role="status" className="flex items-center gap-2 text-muted-foreground">
        {t('暂时无法获取 Connector 安装包。')}
        <Button type="button" size="sm" variant="outline" onClick={() => refetch()}>
          {t('重试')}
        </Button>
      </div>
    )
  const target = chosen ?? data.detected
  const name = 'shunhua-' + data.version + '-' + target
  const path = base + '/' + name + '/'
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3">
        <SelectField
          aria-label={t('系统和处理器')}
          placeholder={t('选择系统和处理器')}
          className="h-9 min-w-0 flex-1"
          value={target}
          onValueChange={choose}
        >
          {[...targets].map(([key, name]) => (
            <SelectItem key={key} value={key}>
              {name}
            </SelectItem>
          ))}
        </SelectField>
        <span className="text-xs text-muted-foreground">{data.version}</span>
        {target ? (
          <Button asChild>
            <a download href={path + name + '.zip'}>
              <Download aria-hidden />
              {t('下载 Connector')}
            </a>
          </Button>
        ) : (
          <Button type="button" disabled>
            <Download aria-hidden />
            {t('下载 Connector')}
          </Button>
        )}
      </div>
      {target && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <a className="shrink-0 text-link hover:underline" download href={path + 'SHA256SUMS'}>
            SHA256SUMS
          </a>
          <code className="flex-1 select-all break-all">{data.sha256[target]}</code>
          <CopyButton value={data.sha256[target]} label="SHA-256" />
        </div>
      )}
    </div>
  )
}
