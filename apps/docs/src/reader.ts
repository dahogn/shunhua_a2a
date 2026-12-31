import copyText from 'copy-text-to-clipboard'

const english = document.documentElement.lang === 'en'
const theme = document.querySelector<HTMLButtonElement>('#theme')!
const language = document.querySelector<HTMLAnchorElement>('#language')!
const sidebar = document.querySelector<HTMLElement>('.sidebar')!
const selected = sidebar.querySelector<HTMLElement>('[aria-current]')!
const appearance = document.documentElement.dataset

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 禁用存储时仍然允许本次操作。
  }
}

language.addEventListener('click', () => remember('shunhua.language', language.lang))
theme.setAttribute('aria-pressed', String(appearance.theme === 'dark'))
theme.addEventListener('click', () => {
  appearance.theme = appearance.theme === 'dark' ? 'light' : 'dark'
  theme.setAttribute('aria-pressed', String(appearance.theme === 'dark'))
  remember('shunhua.docs.theme', appearance.theme)
})

try {
  sidebar.scrollTop = Number(sessionStorage.getItem('shunhua.docs.scroll'))
  window.addEventListener('pagehide', () =>
    sessionStorage.setItem('shunhua.docs.scroll', String(sidebar.scrollTop)),
  )
} catch {
  // 独立打开的页面直接定位当前文章。
}
const box = selected.getBoundingClientRect()
if (box.top < sidebar.getBoundingClientRect().top || box.bottom > window.innerHeight)
  sidebar.scrollTop += box.top - window.innerHeight / 2

const outline = [...document.querySelectorAll<HTMLAnchorElement>('.outline a')]
const rail = document.querySelector('aside')!
const headings = document.querySelectorAll<HTMLElement>('h1, .prose h2, .prose h3')
let active = outline[0]
function highlight() {
  let i = headings.length - 1
  const atEnd =
    window.scrollY > 0 &&
    window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 1
  if (atEnd) {
    const target = outline.findIndex((link) => link.hash === location.hash)
    if (target > 0 && headings[target].getBoundingClientRect().top >= 95) i = target
  } else {
    while (i > 0 && headings[i].getBoundingClientRect().top > 130) i--
  }
  if (active === outline[i]) return
  active.removeAttribute('aria-current')
  active = outline[i]
  active.setAttribute('aria-current', 'location')
  const rect = active.getBoundingClientRect()
  if (rect.top < rail.getBoundingClientRect().top || rect.bottom > window.innerHeight)
    rail.scrollTop += rect.top - window.innerHeight / 2
}
document.addEventListener('scroll', highlight)
window.addEventListener('hashchange', highlight)
highlight()

const raw = document.querySelector<HTMLAnchorElement>('#raw')!
const index = document.querySelector<HTMLAnchorElement>('#ai-index')!
const prompt = document.querySelector<HTMLButtonElement>('#prompt')!
const notice = document.querySelector<HTMLElement>('#notice')!
let timer: number

function instructions() {
  const title = document.querySelector('h1')!.textContent
  const goal = prompt.dataset.goal
  return english
    ? `Help me ${goal}. First read the Markdown source for “${title}” at ${raw.href}
For other articles, see ${index.href}
Check the prerequisites and my project first. Ask me to clarify any ambiguous goals. Use configuration variable names only. Never print keys or sessions.
Verify the expected results step by step with public examples. Tell me what you tested and which steps I still need to complete.`
    : `请帮我${goal}。先读《${title}》的 Markdown 原文 ${raw.href}
需要其他章节时查阅 ${index.href}
先核对操作前提和我的项目情况，目标有歧义时向我确认。只使用配置变量名，勿输出密钥或会话。
验收时用公开样例逐步核对预期结果，说明实际验证了什么、还有哪些步骤需要我完成。`
}

document.addEventListener('click', async (event) => {
  const button = (event.target as Element).closest('#copy, #prompt, .copy-code')
  if (!button) return
  try {
    let text: string
    if (button === prompt) text = instructions()
    else if (button.id === 'copy') {
      const response = await fetch(raw.href)
      if (!response.ok) throw new Error()
      text = await response.text()
    } else text = button.parentElement!.querySelector('code')!.textContent
    // 内网 HTTP 站点可能没有 Clipboard API。若浏览器明确拒绝写入，沿用失败提示。
    if (navigator.clipboard) await navigator.clipboard.writeText(text)
    else if (!copyText(text)) throw new Error('Copy failed')
    notice.textContent = english ? 'Copied to clipboard' : '已复制到剪贴板'
  } catch {
    notice.textContent = english
      ? 'Copy failed. Open the Markdown and copy it manually.'
      : '复制失败，请打开原文手动复制'
  }
  window.clearTimeout(timer)
  timer = window.setTimeout(() => (notice.textContent = ''), 2800)
})
