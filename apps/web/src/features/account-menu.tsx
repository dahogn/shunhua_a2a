import { useT } from '@/i18n'
import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Ellipsis, LogOut, Settings, Shield } from 'lucide-react'
import type { Workspace } from '@shunhua/contracts'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { api, client } from '@/lib/api'
import { Person } from './person'
import { AccountSettings } from './account-settings'

export function AccountMenu({
  user,
  memberships,
  openAdmin,
}: Pick<Workspace, 'user' | 'memberships'> & { openAdmin: () => void }) {
  const t = useT()
  const trigger = useRef<HTMLButtonElement>(null)
  const pendingSettings = useRef(false)
  const [settings, setSettings] = useState(false)
  const logout = useMutation({
    mutationFn: () => api('auth/sign-out', 'POST', {}),
    onSuccess: async () => {
      await client.cancelQueries()
      client.setQueryData(['me'], null)
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
    },
  })
  return (
    <div className="min-w-0 md:w-full md:max-w-60">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            ref={trigger}
            aria-label={t('账户菜单')}
            className="flex w-full items-center justify-between gap-2 rounded-full text-left outline-offset-2 hover:bg-accent data-[state=open]:bg-accent md:rounded-xl md:p-2 md:group-data-[rail=true]/sidebar:p-0.5"
            disabled={logout.isPending}
          >
            <Person user={user} compact />
            <Ellipsis className="size-4 shrink-0 text-muted-foreground max-md:hidden group-data-[rail=true]/sidebar:hidden" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="w-60 min-w-52 rounded-xl p-1.5 shadow-lg md:w-(--radix-dropdown-menu-trigger-width) [&_[role=menuitem]]:gap-3 [&_[role=menuitem]]:rounded-lg [&_[role=menuitem]]:p-2.5"
          onCloseAutoFocus={(event) => {
            if (!pendingSettings.current) return
            event.preventDefault()
            pendingSettings.current = false
            setSettings(true)
          }}
        >
          <div className="p-2 md:hidden">
            <Person user={user} />
          </div>
          <DropdownMenuSeparator className="md:hidden" />
          <DropdownMenuItem
            onSelect={() => {
              pendingSettings.current = true
            }}
          >
            <Settings />
            {t('设置')}
          </DropdownMenuItem>
          {user.role === 'ADMIN' && (
            <DropdownMenuItem onSelect={openAdmin}>
              <Shield />
              {t('平台管理')}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => logout.mutate()}>
            <LogOut />
            {t('退出登录')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {logout.error && (
        <p className="text-sm text-destructive" role="alert">
          {logout.error.message}
        </p>
      )}
      {settings && (
        <AccountSettings
          user={user}
          memberships={memberships}
          close={() => {
            setSettings(false)
            trigger.current?.focus()
          }}
        />
      )}
    </div>
  )
}
