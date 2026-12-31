import * as React from 'react'
import * as SelectPrimitive from '@radix-ui/react-select'
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

function Select({ ...props }: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />
}

function SelectValue({ ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />
}

function SelectTrigger({
  className,
  size = 'default',
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: 'sm' | 'default'
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        'flex w-fit min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-start text-sm outline-none transition-[border-color,box-shadow] *:data-[slot=select-value]:truncate',
        'enabled:hover:border-muted-foreground/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 aria-expanded:border-ring aria-expanded:ring-2 aria-expanded:ring-ring/15 aria-invalid:border-destructive disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-8' : 'h-9',
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform [[aria-expanded=true]>&]:rotate-180" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  container,
  position = 'popper',
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content> &
  Pick<SelectPrimitive.SelectPortalProps, 'container'>) {
  return (
    <SelectPrimitive.Portal container={container}>
      <SelectPrimitive.Content
        data-slot="select-content"
        className={cn(
          'relative z-50 min-w-32 origin-(--radix-select-content-transform-origin) overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95',
          position === 'popper' &&
            'max-h-[min(22rem,var(--radix-select-content-available-height))] max-w-[min(var(--radix-select-content-available-width),max(28rem,var(--radix-select-trigger-width)))]',
          className,
        )}
        position={position}
        sideOffset={5}
        collisionPadding={10}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            'p-1',
            position === 'popper' && 'w-full min-w-(--radix-select-trigger-width) scroll-my-1',
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

function SelectGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <SelectPrimitive.Group className="not-first:mt-1 not-first:border-t not-first:pt-1">
      <SelectPrimitive.Label className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
        {label}
      </SelectPrimitive.Label>
      {children}
    </SelectPrimitive.Group>
  )
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        'relative flex w-full cursor-pointer items-center rounded-sm py-2 ps-2.5 pe-9 text-sm [overflow-wrap:anywhere] outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[state=checked]:bg-link/5 data-[state=checked]:font-medium data-[state=checked]:text-link data-disabled:pointer-events-none data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <span className="absolute inset-e-2.5 flex size-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn('flex cursor-default items-center justify-center py-1', className)}
      {...props}
    >
      <ChevronUpIcon className="size-4" />
    </SelectPrimitive.ScrollUpButton>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn('flex cursor-default items-center justify-center py-1', className)}
      {...props}
    >
      <ChevronDownIcon className="size-4" />
    </SelectPrimitive.ScrollDownButton>
  )
}

type SelectFieldProps = Required<Pick<SelectPrimitive.SelectProps, 'value' | 'onValueChange'>> &
  Pick<SelectPrimitive.SelectProps, 'disabled' | 'name' | 'required' | 'children'> &
  Pick<SelectPrimitive.SelectTriggerProps, 'aria-label' | 'id' | 'title' | 'className'> & {
    placeholder?: string
    emptyLabel?: string
    compact?: boolean
  }

function SelectField({
  id,
  title,
  'aria-label': label,
  className,
  placeholder,
  emptyLabel,
  compact,
  onValueChange,
  children,
  ...props
}: SelectFieldProps) {
  // 原生模态框外的节点不可交互，菜单需挂在所属 dialog 内，避开表单滚动区。
  const [dialog, setDialog] = React.useState<HTMLDialogElement | null>(null)
  const findDialog = React.useCallback((trigger: HTMLButtonElement | null) => {
    if (trigger) setDialog(trigger.closest('dialog'))
  }, [])
  return (
    <Select
      {...props}
      onValueChange={(value) => {
        // ActionDialog 打开前会重置表单。忽略 Radix 此时回传的初始值，保留最新的受控值。
        if (!dialog || dialog.open) onValueChange(value)
      }}
    >
      <SelectTrigger
        ref={findDialog}
        id={id}
        title={title}
        aria-label={label}
        className={cn(
          compact ? 'h-7 max-w-full gap-1 px-2 text-xs' : 'h-10.5 w-full rounded-lg',
          !emptyLabel && 'data-placeholder:text-muted-foreground',
          className,
        )}
      >
        <SelectValue placeholder={emptyLabel ?? placeholder} />
      </SelectTrigger>
      <SelectContent container={dialog} collisionBoundary={dialog ?? undefined} align="start">
        {emptyLabel && <SelectItem value="">{emptyLabel}</SelectItem>}
        {children}
      </SelectContent>
    </Select>
  )
}

export { Select, SelectContent, SelectField, SelectGroup, SelectItem, SelectTrigger, SelectValue }
