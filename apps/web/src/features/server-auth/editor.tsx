import type { ManagedAgent, UpstreamFactor } from '@shunhua/contracts'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/button'
import { SelectField, SelectGroup, SelectItem } from '@/components/ui/select'
import { Factors, methods } from './factors'
import { emptyFactor, names } from './model'
import type { useServerAuth } from './use-server-auth'

type Auth = ReturnType<typeof useServerAuth>

function describe(factors: UpstreamFactor[]) {
  return factors
    .map((f) => {
      if (f.type === 'apiKey') return names.apiKey + ' · ' + f.name
      if (f.type === 'oauth2' && f.scopes.length) return names.oauth2 + ' · ' + f.scopes.join(' ')
      return names[f.type]
    })
    .join(' + ')
}

function CardAccess({ auth, url }: { auth: Auth; url: string }) {
  const t = useT()
  const { business, card, extension } = auth.config
  const { factors } = business
  const hasCredentials = !!factors.length
  const extendedUrl = auth.result?.extendedUrl
  if (auth.keep) return null
  return (
    <>
      {hasCredentials && !Array.isArray(card) && (
        <label className="flex cursor-pointer items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            className="size-4 shrink-0 cursor-pointer accent-primary"
            checked={card === 'reuse'}
            onChange={(e) =>
              auth.change({ ...auth.config, card: e.target.checked ? 'reuse' : undefined })
            }
          />
          {factors.length === 1 && factors[0].type === 'bearer'
            ? t('读取初始卡片时发送令牌')
            : t('读取初始卡片时复用业务凭证')}
        </label>
      )}
      {card !== 'reuse' && (
        <label className="flex cursor-pointer items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            className="size-4 shrink-0 cursor-pointer accent-primary"
            checked={!!card}
            onChange={(e) =>
              auth.change({
                ...auth.config,
                card: e.target.checked ? [emptyFactor('bearer')] : undefined,
              })
            }
          />
          {t('为初始卡片单独配置凭证')}
        </label>
      )}
      {!!card && (
        <div className="space-y-2 rounded-md bg-muted/50 p-3">
          <p className="break-all text-xs text-muted-foreground">
            {t('初始卡片 · ')}
            {url}
          </p>
          {card !== 'reuse' && (
            <Factors
              independent
              values={card}
              set={(next) => auth.change({ ...auth.config, card: next })}
            />
          )}
        </div>
      )}
      {extendedUrl && (
        <>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              className="size-4 shrink-0 cursor-pointer accent-primary"
              checked={!!extension}
              onChange={(e) =>
                auth.change({
                  ...auth.config,
                  extension: e.target.checked ? [emptyFactor('bearer')] : undefined,
                })
              }
            />
            {t('为扩展卡片单独配置凭证')}
          </label>
          {(extension || hasCredentials) && (
            <div className="space-y-2 rounded-md bg-muted/50 p-3">
              <p className="break-all text-xs text-muted-foreground">
                {t('扩展卡片 · ')}
                {extendedUrl}
              </p>
              {extension ? (
                <Factors
                  independent
                  values={extension}
                  set={(next) => auth.change({ ...auth.config, extension: next })}
                />
              ) : (
                <p className="text-xs">{t('授权后，网关将使用业务凭证读取扩展卡片。')}</p>
              )}
              {auth.needsExtension && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!auth.canExtend}
                  onClick={auth.extend}
                >
                  {t('授权并读取扩展卡片')}
                </Button>
              )}
              {auth.extension.error && (
                <p role="alert" className="text-destructive">
                  {auth.extension.error.message}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </>
  )
}

export function ServerAuthEditor({
  auth,
  url,
  agent,
}: {
  auth: Auth
  url: string
  agent?: ManagedAgent
}) {
  const t = useT()
  const { config, saved, changed, choices, result, rpc, validation } = auth
  const { business, card, extension } = config
  const { factors, id } = business
  const withCredentials = !!(factors.length || card || extension || auth.keep)
  const restricted =
    result?.verified || auth.keep || id === 'anonymous'
      ? result?.restrictedSkills?.length
      : undefined
  const savedNames = agent?.authTypes?.map((m) => names[m]).join(' + ')
  const requiresBearer =
    result &&
    !result.anonymous &&
    choices.length === 1 &&
    choices[0].factors.length === 1 &&
    choices[0].factors[0].type === 'bearer'
  return (
    <fieldset className="min-w-0 scroll-mt-4 space-y-3" disabled={auth.pending}>
      <legend className="mb-2 font-medium">{t('服务端认证')}</legend>
      {changed && (
        <p className="text-amber-700 dark:text-amber-400">
          {t('卡片或接口地址已变更，请重新选择认证方式。原凭证不会发送到新地址。')}
        </p>
      )}
      <SelectField
        aria-label={t('服务端认证')}
        value={id}
        placeholder={t('请选择认证方式')}
        onValueChange={auth.choose}
        disabled={auth.pending}
      >
        {id.startsWith('scheme-') && !choices.some((c) => c.id === id) && (
          <SelectItem value={id}>{describe(factors)}</SelectItem>
        )}
        {saved && (
          <SelectItem value="keep">
            {t('保留现有凭证')}
            {savedNames && ' · ' + savedNames}
          </SelectItem>
        )}
        {(!result || result.anonymous || id === 'anonymous') && (
          <SelectItem value="anonymous" disabled={!!result && !result.anonymous}>
            {saved ? t('匿名访问并移除原凭证') : t('匿名访问')}
          </SelectItem>
        )}
        {!!choices.length && (
          <SelectGroup label={t('卡片声明')}>
            {choices.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {describe(id === c.id ? factors : c.factors)}
              </SelectItem>
            ))}
          </SelectGroup>
        )}
        <SelectGroup label={t('手动配置')}>
          {methods.map((method) => (
            <SelectItem key={method} value={method}>
              {names[method]}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectField>
      {requiresBearer && <p className="text-xs">{t('此服务要求 HTTP Bearer 认证。')}</p>}
      {!!factors.length && (
        <Factors
          key={id}
          values={factors}
          set={(values) => auth.change({ ...config, business: { id, factors: values } })}
        />
      )}
      <CardAccess auth={auth} url={url} />
      {withCredentials && (
        <div className="space-y-1 break-all text-xs leading-5 text-muted-foreground">
          {auth.keep && agent?.cardAuthenticated && (
            <p>
              {t('初始卡片 · ')}
              {url}
            </p>
          )}
          {auth.keep && agent?.extendedUrl && (
            <p>
              {t('扩展卡片 · ')}
              {agent.extendedUrl}
            </p>
          )}
          {rpc &&
            !auth.needsExtension &&
            (factors.length > 0 || (auth.keep && agent?.businessAuthenticated)) && (
              <p>
                {t('业务凭证接收地址 · ')}
                {rpc}
              </p>
            )}
          <p>{t('空间内的调用共用上游权限和额度。凭证保存后无法查看，负责人离开后仍然有效。')}</p>
        </div>
      )}
      {result && !result.reason && !auth.needsExtension && (
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!auth.canVerify}
            onClick={auth.verify}
          >
            {validation.isPending ? t('验证中…') : t('验证配置')}
          </Button>
          {validation.error ? (
            <p role="alert" className="text-xs text-destructive">
              {validation.error.message}
            </p>
          ) : (
            <p role="status" className="text-xs leading-5 text-muted-foreground">
              {validation.data?.verified
                ? t('配置验证通过。业务权限以实际调用为准。')
                : t('检查凭证配置和接口连接，不发送业务消息。')}
            </p>
          )}
        </div>
      )}
      {!!restricted && (
        <p className="text-xs leading-5 text-amber-700 dark:text-amber-400">
          {t('当前配置有 {{count}} 项技能不满足认证要求，空间目录将隐藏这些技能。', {
            count: restricted,
          })}
        </p>
      )}
    </fieldset>
  )
}
