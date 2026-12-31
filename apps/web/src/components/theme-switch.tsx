import { useT } from '@/i18n'
import { useEffect } from 'react'
import { Check, Moon, Sun } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTheme } from '@/context/theme-provider'
import { PreferenceMenu } from './preference-menu'

export const themes = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
] as const

export function ThemeSwitch() {
  const t = useT()
  const { theme, resolvedTheme, setTheme } = useTheme()

  /* Update theme-color meta tag
   * when theme is updated */
  useEffect(() => {
    const themeColor = resolvedTheme === 'dark' ? '#151515' : '#fff'
    const metaThemeColor = document.querySelector("meta[name='theme-color']")
    if (metaThemeColor) metaThemeColor.setAttribute('content', themeColor)
    return () => metaThemeColor?.setAttribute('content', '#fff')
  }, [resolvedTheme])

  return (
    <PreferenceMenu
      className="scale-95 rounded-full"
      items={({ DropdownMenuItem }) =>
        themes.map(({ value, label }) => (
          <DropdownMenuItem key={value} onClick={() => setTheme(value)}>
            {t(label)}
            <Check size={14} className={cn('ms-auto', theme !== value && 'hidden')} />
          </DropdownMenuItem>
        ))
      }
    >
      <Sun className="size-[1.2rem] scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
      <Moon className="absolute size-[1.2rem] scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />
      <span className="sr-only">{t('切换主题')}</span>
    </PreferenceMenu>
  )
}
