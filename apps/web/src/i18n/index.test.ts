import { afterEach, expect, test, vi } from 'vitest'
import { changeLanguage, languageChoice, locale, preferredLanguage, translate } from './index'
import { en } from './en'

afterEach(() => changeLanguage('zh-CN'))

test('本机选择优先于浏览器偏好，匹配语言变体并为其余语言提供中文界面', () => {
  expect(preferredLanguage('zh-CN', ['en-US'])).toBe('zh-CN')
  expect(preferredLanguage('en', ['zh-Hans'])).toBe('en')
  expect(preferredLanguage('unknown', ['fr', 'en-GB'])).toBe('en')
  expect(preferredLanguage(null, ['zh-TW', 'en'])).toBe('zh-CN')
  expect(preferredLanguage(null, ['es-ES'])).toBe('zh-CN')
  changeLanguage('__proto__')
  expect(locale()).toBe('zh-CN')
})

test('英文词典加载期间切回中文，以最后一次选择为准', async () => {
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { setItem })
  try {
    const loading = changeLanguage('en')
    expect(setItem).toHaveBeenCalledWith('shunhua.language', 'en')
    await changeLanguage('zh-CN')
    await loading
    expect(setItem).toHaveBeenLastCalledWith('shunhua.language', 'zh-CN')
    expect(languageChoice()).toBe('zh-CN')
    expect(locale()).toBe('zh-CN')
    expect(translate('调用记录')).toBe('调用记录')
  } finally {
    vi.unstubAllGlobals()
  }
})

test('保留用户输入的标点与占位符，切换语言后重新格式化计数', async () => {
  const name = '智能体 <Lab> & {{name}} $t(注册)'
  expect(translate('管理空间「{{name}}」', { name })).toBe('管理空间「' + name + '」')
  expect(translate('共 {{count}} 条', { count: 1 })).toBe('共 1 条')
  await changeLanguage('en')
  expect(translate('管理空间「{{name}}」', { name })).toBe('Manage space “' + name + '”')
  expect(translate('共 {{count}} 条', { count: 1 })).toBe('1 row')
  expect(translate('共 {{count}} 条', { count: 2 })).toBe('2 rows')
  expect(translate('调用记录', { context: 'compact' })).toBe('History')
})

test('每条英文文案保留相同的插值参数', () => {
  const variables = (s: string) => (s.match(/{{\w+}}/g) ?? []).sort()
  for (const [key, translation] of Object.entries(en)) {
    expect(translation.trim(), key).not.toBe('')
    expect(translation, key).not.toMatch(/[\u3400-\u9fff]/u)
    expect(variables(translation), key).toEqual(variables(key))
  }
})
