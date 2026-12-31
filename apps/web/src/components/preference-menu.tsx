import { useRef, useState, type ReactNode } from 'react'
import { useT } from '@/i18n'
import { Button } from './ui/button'

type Menu = typeof import('./ui/dropdown-menu')
const loadMenu = () => import('./ui/dropdown-menu').catch(() => null)

// 先显示相同的按钮，指针或键盘到达时预取菜单，首次打开后由 Radix 管理焦点。
export function PreferenceMenu({
  items,
  ...props
}: {
  children: ReactNode
  className: string
  title?: string
  'aria-label'?: string
  items: (menu: Menu) => ReactNode
}) {
  const t = useT()
  const [menu, setMenu] = useState<Menu | 'idle' | 'opening' | 'failed'>('idle')
  const keyboard = useRef(false)
  const button = { ...props, size: 'icon', variant: 'ghost', type: 'button' } as const
  if (typeof menu !== 'string') {
    const { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } = menu
    return (
      <DropdownMenu modal={false} defaultOpen>
        <DropdownMenuTrigger asChild>
          <Button {...button} />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onFocus={({ currentTarget, target }) => {
            // 首次按键早于 Radix 挂载，补上这一次键盘导航的起点。
            if (!keyboard.current) return
            keyboard.current = false
            if (currentTarget === target)
              currentTarget.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()
          }}
        >
          {items(menu)}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  async function open(fromKeyboard: boolean) {
    keyboard.current = fromKeyboard
    setMenu('opening')
    const loaded = await loadMenu()
    setMenu((current) => (current === 'opening' ? (loaded ?? 'failed') : current))
  }
  const cancel = () => setMenu((current) => (current === 'opening' ? 'idle' : current))
  return (
    <>
      <Button
        {...button}
        aria-haspopup="menu"
        aria-expanded={false}
        aria-busy={menu === 'opening'}
        onPointerEnter={loadMenu}
        onFocus={loadMenu}
        onClick={(event) => (menu === 'opening' ? cancel() : void open(event.detail === 0))}
        onBlur={cancel}
        onKeyDown={(event) => {
          if (event.key === 'Escape') cancel()
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            void open(true)
          }
        }}
      />
      {menu === 'failed' && (
        <span role="alert" className="sr-only">
          {t('请求失败，请稍后重试')}
        </span>
      )}
    </>
  )
}
