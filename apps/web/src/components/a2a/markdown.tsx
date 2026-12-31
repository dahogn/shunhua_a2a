import { translate } from '../../i18n'
import {
  Streamdown,
  defaultComponents,
  defaultRehypePlugins,
  type PluginConfig,
} from 'streamdown/core'
import { cjk } from '@streamdown/cjk'
import { createContext, useContext, useEffect, useState, type ComponentProps } from 'react'
import { externalUrl } from './content'

const prose = { cjk }
const EnableCode = createContext<((plugins: PluginConfig) => void) | null>(null)

// 让 Streamdown 识别代码块。高亮模块加载期间或加载失败时，仍可阅读和复制原文。
function CodeBlock(props: ComponentProps<typeof defaultComponents.pre>) {
  const enable = useContext(EnableCode)
  useEffect(() => {
    if (!enable) return
    import('@streamdown/code').then(({ code }) => enable({ cjk, code })).catch(() => {})
  }, [enable])
  return <defaultComponents.pre {...props} />
}

// 禁止解析原始 HTML。Markdown 图片仅展示说明，链接也必须经过附件的地址检查。
const components = {
  pre: CodeBlock,
  img: ({ alt }: ComponentProps<'img'>) => <span>［{alt || translate('外部图片')}］</span>,
  a: ({ href, children }: ComponentProps<'a'>) => {
    const url = href && externalUrl(href)
    if (!url) return <span>{children}</span>
    return (
      <a
        href={url.href}
        title={url.host}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-4"
      >
        {children}
      </a>
    )
  },
}
const rehypePlugins = [defaultRehypePlugins.sanitize]

export default function Markdown({ text, streaming }: { text: string; streaming: boolean }) {
  const [plugins, setPlugins] = useState<PluginConfig>(prose)
  return (
    <EnableCode value={plugins.code ? null : setPlugins}>
      <Streamdown
        mode={streaming ? 'streaming' : 'static'}
        isAnimating={streaming}
        components={components}
        plugins={plugins}
        skipHtml
        rehypePlugins={rehypePlugins}
        className="min-w-0 space-y-3 leading-relaxed [overflow-wrap:anywhere]"
      >
        {text}
      </Streamdown>
    </EnableCode>
  )
}
