import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { UpstreamFactor } from '@shunhua/contracts'
import { useT } from '@/i18n'
import { SelectField, SelectItem } from '@/components/ui/select'
import { emptyFactor, names, type Method } from './model'

function TextField({
  label,
  value,
  onChange,
  secret,
  placeholder,
  url,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  secret?: boolean
  placeholder?: string
  url?: boolean
}) {
  return (
    <label className="block min-w-0 text-xs">
      {label}
      <input
        type={secret ? 'password' : url ? 'url' : 'text'}
        autoComplete={secret ? 'new-password' : 'off'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className="field mt-1 sm:text-sm"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        required
      />
    </label>
  )
}

function PemFile({
  label,
  value,
  onChange,
}: {
  label: string
  value?: string
  onChange: (value: string) => void
}) {
  const t = useT()
  const [error, setError] = useState(false)
  // 多个文件可以并行读取，完成时保留随后填写的其他字段。
  const update = useRef(onChange)
  useLayoutEffect(() => {
    update.current = onChange
  }, [onChange])
  return (
    <div className="min-w-0">
      <label className="block text-xs">
        {label}
        <input
          type="file"
          accept=".pem,.key,.crt,.cer"
          className="mt-1 block w-full rounded-md border p-2 file:me-3 file:cursor-pointer file:font-medium file:text-link"
          onChange={async (event) => {
            const input = event.currentTarget
            const file = input.files?.[0]
            setError(false)
            onChange('')
            if (!file) return
            const text = file.size <= 32 * 1024 ? await file.text().catch(() => '') : ''
            if (!input.isConnected || input.files?.[0] !== file) return
            if (text.includes('-----BEGIN ')) update.current(text)
            else setError(true)
          }}
        />
      </label>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t('请选择有效的 PEM 文件。')}
        </p>
      )}
      {value && <p className="mt-1 text-xs text-muted-foreground">{t('已载入 PEM')}</p>}
    </div>
  )
}

function OAuthFields({
  value,
  set,
}: {
  value: Extract<UpstreamFactor, { type: 'oauth2' }>
  set: (value: UpstreamFactor) => void
}) {
  const t = useT()
  const methodId = useId()
  const [approved, approve] = useState<string>()
  const tokenUrl = URL.parse(value.tokenUrl)
  const local =
    tokenUrl?.protocol === 'http:' &&
    (/^127\.\d+\.\d+\.\d+$/.test(tokenUrl.hostname) ||
      ['[::1]', 'localhost'].includes(tokenUrl.hostname))
  const valid =
    (tokenUrl?.protocol === 'https:' || local) &&
    !tokenUrl.username &&
    !tokenUrl.password &&
    !tokenUrl.search &&
    !tokenUrl.hash
  const confirmed = valid && (approved === value.tokenUrl || !!value.clientSecret)
  return (
    <>
      <TextField
        label="Token URL"
        url
        value={value.tokenUrl}
        onChange={(tokenUrl) => {
          approve(undefined)
          set({ ...value, tokenUrl, clientSecret: '' })
        }}
      />
      <label className="flex items-start gap-2 text-xs">
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-primary enabled:cursor-pointer"
          checked={confirmed}
          disabled={!valid}
          onChange={(event) => {
            approve(event.target.checked ? value.tokenUrl : undefined)
            if (!event.target.checked) set({ ...value, clientSecret: '' })
          }}
        />
        <span className="break-all">
          {local
            ? t('我已核对并放行此回环地址，允许网关通过 HTTP 发送测试凭证。')
            : t('我已核对上方 HTTPS 地址，允许网关向该地址发送客户端凭证。')}
          {valid && <strong className="mt-1 block font-medium">{tokenUrl.href}</strong>}
        </span>
      </label>
      <fieldset disabled={!confirmed} className="grid min-w-0 grid-cols-2 gap-3">
        <TextField
          label="Client ID"
          value={value.clientId}
          onChange={(clientId) => set({ ...value, clientId })}
        />
        <TextField
          label="Client Secret"
          secret
          value={value.clientSecret}
          onChange={(clientSecret) => set({ ...value, clientSecret })}
        />
      </fieldset>
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div className="min-w-0">
          <label htmlFor={methodId}>{t('客户端认证方式')}</label>
          <SelectField
            id={methodId}
            className="mt-1"
            value={value.clientAuth ?? 'basic'}
            onValueChange={(clientAuth: 'basic' | 'post') => set({ ...value, clientAuth })}
          >
            <SelectItem value="basic">client_secret_basic</SelectItem>
            <SelectItem value="post">client_secret_post</SelectItem>
          </SelectField>
        </div>
        <label>
          {t('Scopes（空格分隔，选填）')}
          <input
            className="field mt-1 sm:text-sm"
            autoComplete="off"
            spellCheck={false}
            value={value.scopes.join(' ')}
            onChange={(e) => set({ ...value, scopes: e.target.value.split(/\s+/) })}
          />
        </label>
      </div>
    </>
  )
}

function FactorFields({
  value,
  set,
}: {
  value: UpstreamFactor
  set: (value: UpstreamFactor) => void
}) {
  const t = useT()
  const locationId = useId()
  switch (value.type) {
    case 'bearer':
      return (
        <TextField
          label={t('上游 Bearer 令牌')}
          secret
          value={value.token}
          placeholder={t('仅填写令牌，不含 Bearer 前缀')}
          onChange={(token) => set({ ...value, token })}
        />
      )
    case 'basic':
      return (
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={t('上游用户名')}
            value={value.username}
            onChange={(username) => set({ ...value, username })}
          />
          <TextField
            label={t('上游密码')}
            secret
            value={value.password}
            onChange={(password) => set({ ...value, password })}
          />
        </div>
      )
    case 'apiKey':
      return (
        <>
          <div className="grid grid-cols-[1fr_1.3fr_1.6fr] gap-3">
            <div className="min-w-0 text-xs">
              <label htmlFor={locationId}>{t('参数位置')}</label>
              <SelectField
                id={locationId}
                className="mt-1"
                value={value.location}
                onValueChange={(location: typeof value.location) => set({ ...value, location })}
              >
                <SelectItem value="header">Header</SelectItem>
                <SelectItem value="query">Query</SelectItem>
                <SelectItem value="cookie">Cookie</SelectItem>
              </SelectField>
            </div>
            <TextField
              label={t('参数名称')}
              value={value.name}
              onChange={(name) => set({ ...value, name })}
            />
            <TextField
              label={t('上游 API Key')}
              secret
              value={value.value}
              onChange={(key) => set({ ...value, value: key })}
            />
          </div>
          {value.location === 'query' && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {t('查询参数可能出现在上游访问日志中。优先使用 Header。')}
            </p>
          )}
        </>
      )
    case 'oauth2':
      return <OAuthFields value={value} set={set} />
    case 'mtls':
      return (
        <div className="grid grid-cols-2 gap-3">
          <PemFile
            label={t('客户端证书链（PEM）')}
            value={value.cert}
            onChange={(cert) => set({ ...value, cert })}
          />
          <PemFile
            label={t('客户端私钥（PEM）')}
            value={value.key}
            onChange={(key) => set({ ...value, key })}
          />
          <PemFile
            label={t('受信任 CA（PEM，选填）')}
            value={value.ca}
            onChange={(ca) => set({ ...value, ca: ca || undefined })}
          />
        </div>
      )
  }
}

export const methods = Object.keys(names) as Method[]

export function Factors({
  values,
  set,
  independent = false,
}: {
  values: UpstreamFactor[]
  set: (factors: UpstreamFactor[]) => void
  independent?: boolean
}) {
  const t = useT()
  const canAdd = (method: Method) =>
    method === 'apiKey' ||
    (method === 'mtls'
      ? !values.some((f) => f.type === 'mtls')
      : values.every((f) => f.type === 'apiKey' || f.type === 'mtls'))
  return (
    <div className="space-y-3">
      {values.map((factor, index) => (
        <div key={index + factor.type} className="space-y-2">
          {(values.length > 1 || independent) && (
            <div className="flex items-center justify-between text-xs font-medium">
              {index === 0 && independent ? (
                <SelectField
                  aria-label={t('卡片认证方式')}
                  value={factor.type}
                  onValueChange={(method: Method) => set([emptyFactor(method)])}
                >
                  {methods.map((m) => (
                    <SelectItem key={m} value={m}>
                      {names[m]}
                    </SelectItem>
                  ))}
                </SelectField>
              ) : (
                names[factor.type]
              )}
              {index > 0 && (
                <button
                  type="button"
                  className="text-link hover:underline"
                  onClick={() => set(values.filter((_, i) => i !== index))}
                >
                  {t('移除此项')}
                </button>
              )}
            </div>
          )}
          <FactorFields value={factor} set={(next) => set(values.with(index, next))} />
        </div>
      ))}
      {values.length < 8 && (
        <SelectField
          compact
          className="border-transparent bg-transparent px-0 font-medium data-placeholder:text-link enabled:hover:border-transparent enabled:hover:underline"
          aria-label={t('添加组合认证')}
          placeholder={t('添加组合认证')}
          value=""
          onValueChange={(method: Method) => set([...values, emptyFactor(method)])}
        >
          {methods.filter(canAdd).map((m) => (
            <SelectItem key={m} value={m}>
              {names[m]}
            </SelectItem>
          ))}
        </SelectField>
      )}
    </div>
  )
}
