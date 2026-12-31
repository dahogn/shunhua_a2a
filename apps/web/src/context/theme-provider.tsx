import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'

type Theme = 'dark' | 'light' | 'system'
type ResolvedTheme = Exclude<Theme, 'system'>

const THEME_COOKIE_NAME = 'vite-ui-theme'
const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365 // 1 year

type ThemeProviderState = {
  resolvedTheme: ResolvedTheme
  theme: Theme
  setTheme: (theme: Theme) => void
}

function readTheme(): Theme {
  const parts = `; ${document.cookie}`.split(`; ${THEME_COOKIE_NAME}=`)
  return (parts.length === 2 && (parts[1].split(';')[0] as Theme)) || 'system'
}

const ThemeContext = createContext<ThemeProviderState | null>(null)

const colorScheme = '(prefers-color-scheme: dark)'
function subscribeToScheme(notify: () => void) {
  const media = window.matchMedia(colorScheme)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}
const systemDark = () => window.matchMedia(colorScheme).matches

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, updateTheme] = useState(readTheme)

  const dark = useSyncExternalStore(subscribeToScheme, systemDark)
  const resolvedTheme: ResolvedTheme = theme === 'system' ? (dark ? 'dark' : 'light') : theme

  useEffect(() => {
    const root = window.document.documentElement
    root.classList.remove('light', 'dark')
    root.classList.add(resolvedTheme)
  }, [resolvedTheme])

  const setTheme = (theme: Theme) => {
    document.cookie = `${THEME_COOKIE_NAME}=${theme}; path=/; max-age=${THEME_COOKIE_MAX_AGE}`
    updateTheme(theme)
  }

  return <ThemeContext value={{ resolvedTheme, theme, setTheme }}>{children}</ThemeContext>
}

export const useTheme = () => {
  const context = useContext(ThemeContext)

  if (!context) throw new Error('useTheme must be used within a ThemeProvider')

  return context
}
