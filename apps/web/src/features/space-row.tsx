import { useT } from '@/i18n'
import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Lines } from '@/components/loading'
import type { Space, SpaceDeletionPreview, SpaceRole } from '@shunhua/contracts'
import { Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { ActionDialog } from '@/components/action-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { api, client } from '@/lib/api'
import { cn } from '@/lib/utils'

export function RenameSpace({ space, close }: { space: Space; close: () => void }) {
  const t = useT()
  const rename = useMutation({
    mutationFn: (name: string) => api('spaces/' + space.id, 'PATCH', { name }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['me'] })
      close()
    },
  })
  return (
    <div className="min-w-0 flex-1">
      <Input
        aria-label={t('新空间名称')}
        className="h-8 bg-background px-2"
        defaultValue={space.name}
        maxLength={64}
        autoFocus
        autoComplete="off"
        spellCheck={false}
        readOnly={rename.isPending}
        aria-invalid={rename.isError}
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || rename.isPending) return
          if (event.key !== 'Enter' && event.key !== 'Escape') return
          event.preventDefault()
          if (event.key === 'Escape') event.currentTarget.value = space.name
          event.currentTarget.blur()
        }}
        onBlur={(event) => {
          if (rename.isPending) return
          const name = event.currentTarget.value.trim()
          if (!name || name === space.name) close()
          else rename.mutate(name)
        }}
      />
      {rename.error && (
        <p className="mt-1 text-xs text-destructive" role="alert">
          {rename.error.message}
        </p>
      )}
    </div>
  )
}

type SpaceRowProps = {
  space: Space
  role: SpaceRole
  active: boolean
  open: () => void
  pending?: number
  review: () => void
}
type Action = 'rename' | 'delete'

export function SpaceRow({ space, role, active, open, pending, review }: SpaceRowProps) {
  const t = useT()
  const [action, setAction] = useState<Action>()
  const next = useRef<Action | undefined>(undefined)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => {
    setAction(undefined)
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) trigger.current?.focus()
    })
  }
  const icon = (
    <span
      aria-hidden
      className="relative grid size-6 shrink-0 place-items-center rounded-lg bg-foreground text-xs font-medium text-background"
    >
      {Array.from(space.name)[0]}
      {!!pending && role !== 'MEMBER' && (
        <span className="absolute -end-0.5 -top-0.5 hidden size-2 rounded-full bg-blue-500 ring-2 ring-sidebar md:group-data-[rail=true]/sidebar:block" />
      )}
    </span>
  )
  return (
    <div
      className={cn(
        'group/space flex min-h-10 max-w-full shrink-0 items-center rounded-xl hover:bg-accent/60 has-[[data-state=open]]:bg-accent/60',
        active && 'bg-accent hover:bg-accent',
      )}
    >
      {action === 'rename' ? (
        <div className="flex w-52 max-w-full items-center gap-2 py-1 pr-1 pl-3 md:w-full">
          {icon}
          <RenameSpace space={space} close={close} />
        </div>
      ) : (
        <Button
          title={space.name}
          variant="ghost"
          aria-current={active ? 'page' : undefined}
          className="h-10 min-w-0 flex-1 shrink justify-start gap-3 rounded-xl px-3 hover:bg-transparent aria-[current=page]:font-semibold md:group-data-[rail=true]/sidebar:px-2"
          onClick={open}
        >
          {icon}
          <span className="truncate md:group-data-[rail=true]/sidebar:sr-only">{space.name}</span>
        </Button>
      )}
      {!!pending && role !== 'MEMBER' && action !== 'rename' && (
        <Button
          size="sm"
          variant="secondary"
          title={t('加入申请')}
          aria-label={t('审核「{{name}}」的 {{count}} 条加入申请', {
            name: space.name,
            count: pending,
          })}
          className="h-6 min-w-6 bg-blue-100 px-1.5 text-xs text-blue-900 hover:bg-blue-200 md:group-data-[rail=true]/sidebar:hidden dark:bg-blue-950 dark:text-blue-200"
          onClick={review}
        >
          {pending}
        </Button>
      )}
      {role !== 'MEMBER' && action !== 'rename' && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              ref={trigger}
              variant="ghost"
              size="icon"
              aria-label={t('管理空间「{{name}}」', { name: space.name })}
              title={t('空间操作')}
              className={cn(
                'mr-1 size-9 text-muted-foreground hover:bg-foreground/10 hover:text-foreground data-[state=open]:bg-foreground/10 md:size-8 [&_svg]:size-5',
                'md:group-data-[rail=true]/sidebar:hidden',
                !active &&
                  'md:pointer-fine:opacity-0 group-hover/space:opacity-100 group-focus-within/space:opacity-100 data-[state=open]:opacity-100',
              )}
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            collisionPadding={8}
            className="w-40 rounded-xl p-1.5 shadow-lg"
            onCloseAutoFocus={(event) => {
              // 等菜单释放焦点再进入编辑或确认，避免输入框刚打开就失焦提交。
              if (!next.current) return
              event.preventDefault()
              setAction(next.current)
              next.current = undefined
            }}
          >
            <DropdownMenuItem
              className="gap-3 rounded-lg p-2.5"
              onSelect={() => {
                next.current = 'rename'
              }}
            >
              <Pencil />
              {t('重命名')}
            </DropdownMenuItem>
            {role === 'OWNER' && (
              <>
                <DropdownMenuSeparator className="mx-1 my-1" />
                <DropdownMenuItem
                  className="gap-3 rounded-lg p-2.5 text-destructive focus:bg-destructive/10 focus:text-destructive"
                  onSelect={() => {
                    next.current = 'delete'
                  }}
                >
                  <Trash2 className="text-destructive" />
                  {t('删除')}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {action === 'delete' && role === 'OWNER' && <DeleteSpace space={space} close={close} />}
    </div>
  )
}

function DeletionDetails({
  impact,
  error,
}: {
  impact?: SpaceDeletionPreview
  error: Error | null
}) {
  const t = useT()
  if (error)
    return (
      <p role="alert" className="text-destructive">
        {error.message}
      </p>
    )
  if (!impact)
    return <Lines label={t('正在核对删除范围…')} className="mb-5 rounded-lg border p-3" />
  return (
    <div className="mb-5 space-y-3">
      <div className="rounded-lg border bg-muted/40 p-3">
        <p className="font-semibold break-all">{impact.name}</p>
        <p className="mt-1 font-mono text-xs break-all text-muted-foreground">ID · {impact.id}</p>
        <p className="mt-3">
          {t('当前可见 ')}
          {t('{{count}} 名成员', { count: impact.members })} ·{' '}
          {t('{{count}} 个智能体', { count: impact.agents })} ·{' '}
          {t('{{count}} 条调用记录', { count: impact.invocations })}
        </p>
      </div>
      <p>
        {t(
          '将删除整个空间的成员关系、邀请、加入申请、密钥、智能体注册、会话、任务绑定及全部调用记录和正文，包括你无权查看的内容。',
        )}
      </p>
      <p className="text-muted-foreground">
        {t('用户账号和外部服务会保留。外部任务可能继续运行，删除后无法通过该空间查询或取消。')}
      </p>
    </div>
  )
}

function DeleteSpace({ space, close }: { space: Space; close: () => void }) {
  const t = useT()
  const path = 'spaces/' + space.id
  const [name, setName] = useState('')
  const preview = useQuery({
    queryKey: ['deletion-preview', space.id],
    queryFn: () => api<SpaceDeletionPreview>(path + '/deletion-preview'),
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  const impact = preview.isSuccess && !preview.isFetching ? preview.data : undefined
  return (
    <ActionDialog
      title={t('永久删除空间')}
      detail={t('所有成员都将失去访问权限。删除后无法恢复。')}
      confirm={t('永久删除')}
      danger
      onClose={close}
      canConfirm={!!impact && name.trim() === impact.name}
      run={(value) => api(path, 'DELETE', { name: value })}
    >
      <DeletionDetails impact={impact} error={preview.error} />
      {impact && (
        <label className="block">
          {t('输入当前空间名称以确认删除')}
          <input
            className="field mt-2"
            name="value"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={64}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            required
          />
        </label>
      )}
    </ActionDialog>
  )
}
