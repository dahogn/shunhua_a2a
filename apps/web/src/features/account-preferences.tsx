import { useId, type ComponentProps } from 'react'
import type { Workspace } from '@shunhua/contracts'
import { Check } from 'lucide-react'
import { themes } from '@/components/theme-switch'
import { SelectField, SelectItem } from '@/components/ui/select'
import { useTheme } from '@/context/theme-provider'
import { changeLanguage, languageChoice, languages, useT } from '@/i18n'
import { cn } from '@/lib/utils'
import { startPages, useWorkspacePreferences } from './workspace-preferences'

function Preference({ label, ...props }: { label: string } & ComponentProps<typeof SelectField>) {
  const id = useId()
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <label className="font-medium" htmlFor={id}>
        {label}
      </label>
      <SelectField id={id} className="h-9 min-w-0 basis-[52%]" {...props} />
    </div>
  )
}

export function GeneralSettings({ user, memberships }: Pick<Workspace, 'user' | 'memberships'>) {
  const t = useT()
  const { spaceId, page, saveFailed, setSpaceId, setPage } = useWorkspacePreferences(
    user.id,
    memberships,
  )
  const last = t('上次访问的空间')
  const names = new Set([last])
  const duplicates = new Set<string>()
  for (const { space } of memberships) {
    if (names.has(space.name)) duplicates.add(space.name)
    names.add(space.name)
  }
  return (
    <>
      <Appearance />
      <div className="mt-5 divide-y border-t">
        <Preference label={t('界面语言')} value={languageChoice()} onValueChange={changeLanguage}>
          <SelectItem value="system">{t('跟随系统')}</SelectItem>
          {Object.entries(languages).map(([value, label]) => (
            <SelectItem key={value} value={value} lang={value}>
              {label}
            </SelectItem>
          ))}
        </Preference>
        <Preference
          label={t('默认工作空间')}
          value={spaceId}
          onValueChange={setSpaceId}
          disabled={!memberships.length}
          emptyLabel={memberships.length ? last : t('尚未加入空间')}
        >
          {memberships.map(({ space }) => (
            <SelectItem key={space.id} value={space.id}>
              {duplicates.has(space.name) ? space.id.slice(-6) + ' · ' + space.name : space.name}
            </SelectItem>
          ))}
        </Preference>
        <Preference label={t('默认进入页面')} value={page} onValueChange={setPage}>
          {startPages.map((name) => (
            <SelectItem key={name} value={name}>
              {t(name)}
            </SelectItem>
          ))}
        </Preference>
      </div>
      {saveFailed ? (
        <p role="alert" className="mt-1 text-xs leading-5 text-destructive">
          {t('未能保存偏好，请检查浏览器的本地存储设置。')}
        </p>
      ) : (
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {t('默认空间和页面保存在此浏览器，下次打开工作空间时生效。')}
        </p>
      )}
    </>
  )
}

function Appearance() {
  const t = useT()
  const { theme, setTheme } = useTheme()
  return (
    <fieldset>
      <legend className="mb-3 font-medium">{t('主题')}</legend>
      <div className="grid grid-cols-3 gap-3">
        {themes.map(({ value, label }) => (
          <label key={value} className="cursor-pointer text-center">
            <input
              className="peer sr-only"
              type="radio"
              name="theme"
              checked={theme === value}
              onChange={() => setTheme(value)}
            />
            <span
              aria-hidden
              className={cn(
                'relative mb-2 flex h-20 overflow-hidden rounded-xl border p-1 peer-checked:ring-2 peer-checked:ring-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4',
                value === 'light'
                  ? 'bg-white'
                  : value === 'dark'
                    ? 'bg-zinc-900'
                    : 'bg-linear-to-r from-white from-50% to-zinc-900 to-50%',
              )}
            >
              <span className="w-1/4 rounded-lg bg-zinc-400/20" />
              <span className="m-auto grid w-1/2 gap-1.5">
                <span className="h-1 w-2/3 rounded-full bg-zinc-500" />
                <span className="h-1 rounded-full bg-zinc-400/50" />
                <span className="h-1 w-4/5 rounded-full bg-zinc-400/50" />
              </span>
              {theme === value && (
                <Check className="absolute right-1.5 bottom-1.5 size-4 rounded-full bg-primary p-0.5 text-primary-foreground" />
              )}
            </span>
            {t(label)}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
