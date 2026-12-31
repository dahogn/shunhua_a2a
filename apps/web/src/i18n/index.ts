import { useCallback } from 'react'
import i18n from 'i18next'
import { initReactI18next, useTranslation } from 'react-i18next'
import type { en } from './en'
import { isPlatformMessage } from '@shunhua/contracts/messages'

export const languages = { 'zh-CN': '简体中文', en: 'English' } as const
type Locale = keyof typeof languages
type LanguageChoice = Locale | 'system'
export type Message = keyof typeof en
type Translate = (key: Message, values?: Record<string, unknown>) => string
const preference = 'shunhua.language'

function isLocale(value: string | null): value is Locale {
  return value !== null && Object.hasOwn(languages, value)
}

export function preferredLanguage(saved: string | null, browser: readonly string[]): Locale {
  if (isLocale(saved)) return saved
  for (const tag of browser) {
    if (/^en(-|$)/i.test(tag)) return 'en'
    if (/^zh(-|$)/i.test(tag)) return 'zh-CN'
  }
  return 'zh-CN'
}

function initialChoice(): LanguageChoice {
  try {
    const saved = localStorage.getItem(preference)
    if (isLocale(saved)) return saved
  } catch {
    // 浏览器禁用存储时仍能在当前页面切换。
  }
  return 'system'
}

let choice: LanguageChoice = 'system'
export const languageChoice = () => choice
const resolveLanguage = (value: LanguageChoice) =>
  preferredLanguage(value, typeof window === 'undefined' ? [] : navigator.languages)

// 中文原文作键。仅翻译产品文案，用户输入与协议数据通过参数传入。
void i18n.use(initReactI18next).init({
  resources: { 'zh-CN': { translation: { 账号正常: '正常' } } },
  lng: 'zh-CN',
  fallbackLng: false,
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
  initAsync: false,
})

export const locale = () => i18n.language as Locale
export const translate: Translate = (key, values) => i18n.t(key, values ?? {})

// 只替换网关自身的诊断，保留上游提供的错误详情。
export function diagnosticText(value: string) {
  return isPlatformMessage(value) ? translate(value) : value
}

// 保存错误时保留文案键或动态参数，语言切换无需重新提交请求。
export class LocalizedError extends Error {
  constructor(private readonly key: Message | (() => string)) {
    super()
  }
  override get message() {
    return typeof this.key === 'function' ? this.key() : translate(this.key)
  }
}

export function useT(): Translate {
  const { t } = useTranslation()
  return useCallback((key, values) => t(key, values ?? {}), [t])
}

function saveChoice(value: LanguageChoice) {
  try {
    if (value === 'system') localStorage.removeItem(preference)
    else localStorage.setItem(preference, value)
  } catch {
    // 与读取偏好时相同，继续使用内存中的设置。
  }
}

let requested = initialChoice()

async function activate(value: LanguageChoice) {
  requested = value
  const next = resolveLanguage(value)
  if (next === 'en' && !i18n.hasResourceBundle('en', 'translation')) {
    const bundle = await import('./en').catch(() => null)
    // 下载期间可能已再次切换语言，或系统偏好已改变。
    if (requested !== value || resolveLanguage(value) !== next) return
    if (!bundle) {
      requested = choice
      return
    }
    i18n.addResourceBundle('en', 'translation', bundle.en)
  }
  choice = value
  await i18n.changeLanguage(next)
}

export const languageReady = activate(requested)

export function changeLanguage(value: string) {
  if (value !== 'system' && !isLocale(value)) return
  // 官网链接会打开新文档，用户可能在词典下载完成前就离开当前页。
  saveChoice(value)
  return activate(value)
}

if (typeof window !== 'undefined') {
  window.addEventListener('languagechange', () => {
    if (requested === 'system') void activate('system')
  })
}

export function docsUrl(path = '') {
  return (locale() === 'en' ? '/docs/en/' : '/docs/') + path
}

export function dateFormat(options: Intl.DateTimeFormatOptions) {
  const formats = new Map<Locale, Intl.DateTimeFormat>()
  return (date: Date) => {
    const lang = locale()
    if (!formats.has(lang)) formats.set(lang, new Intl.DateTimeFormat(lang, options))
    return formats.get(lang)!.format(date)
  }
}
