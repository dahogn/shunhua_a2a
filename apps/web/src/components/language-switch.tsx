import { Languages } from 'lucide-react'
import { changeLanguage, languageChoice, languages, useT } from '@/i18n'
import { PreferenceMenu } from './preference-menu'

export function LanguageSwitch() {
  const t = useT()
  return (
    <PreferenceMenu
      className="shrink-0 rounded-full"
      aria-label={t('切换语言')}
      title={t('切换语言')}
      items={({ DropdownMenuRadioGroup, DropdownMenuRadioItem }) => (
        <DropdownMenuRadioGroup value={languageChoice()} onValueChange={changeLanguage}>
          <DropdownMenuRadioItem value="system">{t('跟随系统')}</DropdownMenuRadioItem>
          {Object.entries(languages).map(([value, label]) => (
            <DropdownMenuRadioItem key={value} value={value} lang={value}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      )}
    >
      <Languages className="size-[1.15rem]" />
    </PreferenceMenu>
  )
}
