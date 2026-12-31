import { useT } from '@/i18n'
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { client } from '@/lib/api'
import { cn } from '@/lib/utils'

type DialogProps = {
  trigger?: ReactNode
  title: string
  detail: string
  confirm: string | null
  footerStart?: ReactNode
  danger?: boolean
  field?: 'name' | 'email'
  children?: ReactNode
  run: (value: string, data: FormData) => Promise<unknown>
  variant?: 'outline' | 'ghost' | 'default'
  size?: 'sm' | 'default' | 'icon'
  canConfirm?: boolean
  onOpen?: () => void
  onClose?: () => void
  wide?: boolean
  fixedSize?: boolean
}

export function ActionDialog({
  trigger,
  title,
  detail,
  confirm,
  footerStart,
  danger,
  field,
  children,
  run,
  variant,
  size,
  canConfirm = true,
  onOpen,
  onClose,
  wide,
  fixedSize,
}: DialogProps) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const standalone = trigger === undefined
  // 从菜单选择操作时，由调用方挂载弹窗，菜单本身已关闭。
  useLayoutEffect(() => {
    if (standalone && !ref.current?.open) ref.current?.showModal()
  }, [standalone])
  const action = useMutation({
    gcTime: 0,
    mutationFn: async (data: FormData) => {
      return run(String(data.get('value') ?? '').trim(), data)
    },
    onSuccess: async (result) => {
      if (result === false) return
      ref.current?.close()
      await client.invalidateQueries()
    },
  })
  return (
    <>
      {!standalone && (
        <Button
          variant={variant}
          size={size}
          disabled={action.isPending}
          onClick={() => {
            action.reset()
            onOpen?.()
            const dialog = ref.current!
            dialog.querySelector('form')?.reset()
            dialog.showModal()
            dialog.querySelector<HTMLElement>('input, textarea, select, button')?.focus()
          }}
        >
          {trigger}
        </Button>
      )}
      <dialog
        ref={ref}
        onCancel={(e) => {
          if (action.isPending) e.preventDefault()
        }}
        onClose={() => {
          action.reset()
          onClose?.()
        }}
        aria-labelledby={id}
        aria-describedby={id + '-detail'}
        className={cn(
          'm-auto max-h-[90svh] overflow-y-auto rounded-xl border bg-popover p-6 text-left text-popover-foreground shadow-xl backdrop:bg-black/45',
          wide ? 'w-[min(92vw,38rem)]' : 'w-[min(92vw,26rem)]',
          fixedSize &&
            'h-[600px] max-h-[calc(100dvh-1.5rem)] w-[640px] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden p-0 open:flex',
        )}
      >
        <h2
          id={id}
          className={cn(
            'text-lg font-semibold break-words',
            fixedSize && 'px-4 pt-4 sm:px-6 sm:pt-6',
          )}
        >
          {title}
        </h2>
        <p
          id={id + '-detail'}
          className={cn(
            'mt-2 text-sm break-words text-muted-foreground',
            fixedSize && 'px-4 sm:px-6',
          )}
        >
          {detail}
        </p>
        <form
          className={cn('mt-5 text-sm', fixedSize && 'mt-4 flex min-h-0 flex-1 flex-col')}
          onChange={() => {
            if (action.isError) action.reset()
          }}
          onClick={(e) => {
            if (action.isError && (e.target as Element).closest('button[type="button"]'))
              action.reset()
          }}
          onSubmit={(e) => {
            e.preventDefault()
            if (confirm && canConfirm && !action.isPending)
              action.mutate(new FormData(e.currentTarget))
          }}
        >
          {field && (
            <>
              <label htmlFor={id + '-input'}>
                {field === 'name' ? t('空间名称') : t('成员邮箱')}
              </label>
              <input
                id={id + '-input'}
                name="value"
                className="field mt-2"
                type={field === 'email' ? 'email' : 'text'}
                autoComplete="off"
                spellCheck={false}
                placeholder={field === 'email' ? 'name@example.com' : t('例如，开发团队')}
                required
                maxLength={field === 'name' ? 64 : 254}
                pattern=".*\S.*"
              />
            </>
          )}
          {children}
          <div
            className={
              fixedSize
                ? 'shrink-0 border-t px-4 py-3 sm:px-6 sm:py-4'
                : wide
                  ? 'sticky -bottom-6 -mx-6 -mb-6 mt-6 border-t bg-popover px-6 py-4'
                  : 'mt-6'
            }
          >
            {action.error && (
              <p role="alert" className="mb-3 text-destructive">
                {action.error.message}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              {footerStart && <div className="me-auto">{footerStart}</div>}
              <Button
                variant="outline"
                disabled={action.isPending}
                type="button"
                onClick={() => ref.current?.close()}
              >
                {t('取消')}
              </Button>
              {confirm && (
                <Button
                  type="submit"
                  className={fixedSize ? 'min-w-28' : undefined}
                  variant={danger ? 'destructive' : 'default'}
                  disabled={!canConfirm || action.isPending}
                >
                  {action.isPending ? t('处理中…') : confirm}
                </Button>
              )}
            </div>
          </div>
        </form>
      </dialog>
    </>
  )
}
