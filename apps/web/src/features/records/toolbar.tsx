import { useT } from '@/i18n'
import { CirclePlus, X } from 'lucide-react'
import { operations, invocationStatuses } from '@shunhua/contracts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu'

export const emptyFilters = {
  q: '',
  method: '',
  status: '',
  from: '',
  to: '',
  target: undefined as { id: string; name: string } | undefined,
}
type Filters = typeof emptyFilters

export function DataTableToolbar({
  filters,
  change,
}: {
  filters: Filters
  change: (filters: Filters) => void
}) {
  const t = useT()
  function filter(key: 'method' | 'status', title: string, options: Record<string, string>) {
    const value = filters[key]
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="border-dashed">
            <CirclePlus />
            {title}
            {value && (
              <span className="ms-1 border-s ps-2 text-teal-700 dark:text-teal-300">
                {options[value]}
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup
            value={value}
            onValueChange={(v) => change({ ...filters, [key]: v })}
          >
            <DropdownMenuRadioItem value="">
              {key === 'method' ? t('全部操作') : t('全部状态')}
            </DropdownMenuRadioItem>
            {Object.entries(options).map(([id, label]) => (
              <DropdownMenuRadioItem key={id} value={id}>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {filters.target && (
        <Button
          variant="outline"
          size="sm"
          className="max-w-full"
          onClick={() => change({ ...filters, target: undefined })}
        >
          <span className="truncate">
            {t('目标 · ')}
            {filters.target.name}
          </span>
          <X />
        </Button>
      )}
      <Input
        type="search"
        aria-label={t('搜索调用方或目标智能体，或输入完整 Trace ID')}
        maxLength={128}
        placeholder={t('调用方、目标或完整 Trace ID')}
        value={filters.q}
        onChange={(e) => change({ ...filters, q: e.target.value })}
        className="h-8 w-full sm:w-60"
      />
      {filter(
        'method',
        t('操作'),
        Object.fromEntries(operations.map((m) => [m, m === 'Invalid' ? t('无效请求') : m])),
      )}
      {filter(
        'status',
        t('状态'),
        Object.fromEntries(
          Object.entries(invocationStatuses).map(([key, message]) => [key, t(message)]),
        ),
      )}
      <div className="flex items-center gap-1 text-muted-foreground">
        <Input
          type="date"
          aria-label={t('开始日期')}
          value={filters.from}
          max={filters.to}
          className="h-8 w-37 px-2 text-sm"
          onChange={(e) => change({ ...filters, from: e.target.value })}
        />
        {t('至')}
        <Input
          type="date"
          aria-label={t('结束日期')}
          value={filters.to}
          min={filters.from}
          className="h-8 w-37 px-2 text-sm"
          onChange={(e) => change({ ...filters, to: e.target.value })}
        />
      </div>
      {Object.values(filters).some(Boolean) && (
        <Button variant="ghost" size="sm" onClick={() => change(emptyFilters)}>
          {t('重置')}
          <X />
        </Button>
      )}
    </div>
  )
}
