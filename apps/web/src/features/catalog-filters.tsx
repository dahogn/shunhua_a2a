import { locale, useT } from '@/i18n'
import { Search } from 'lucide-react'
import type { AgentSummary } from '@shunhua/contracts'
import { SelectField, SelectItem } from '@/components/ui/select'

const scopes = ['全部', '可试用', '我负责'] as const
type Scope = (typeof scopes)[number]
export type CatalogFilter = { input: string; scope: Scope; tag: string }
export const initialFilter: CatalogFilter = { input: '', scope: '全部', tag: '' }

export function CatalogFilters({
  filter,
  onChange,
  entries,
  groups,
  loading,
}: {
  filter: CatalogFilter
  onChange: (next: CatalogFilter) => void
  entries: AgentSummary[]
  groups: Record<Scope, AgentSummary[]>
  loading: boolean
}) {
  const t = useT()
  const { input, scope, tag } = filter
  const tags = new Set(
    loading ? [] : entries.flatMap((agent) => agent.tags).filter((label) => label.trim()),
  )
  if (tag) tags.add(tag)
  return (
    <search className="@container mb-6 flex flex-wrap items-center gap-x-2 gap-y-3 sm:gap-x-4">
      <label className="relative min-w-0 flex-[1_1_18rem]">
        <span className="sr-only">{t('搜索智能体')}</span>
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 start-4 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <input
          className="field h-10 rounded-full border-transparent bg-muted ps-10 focus-visible:bg-background sm:text-sm"
          type="search"
          placeholder={t('搜索名称、描述、技能或标签')}
          maxLength={128}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          value={input}
          onChange={(e) => onChange({ ...filter, input: e.target.value })}
        />
      </label>
      <fieldset className="flex min-w-0 flex-wrap items-center gap-1">
        <legend className="sr-only">{t('智能体范围')}</legend>
        {scopes.map((label) => (
          <label
            key={label}
            className="flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-sm text-muted-foreground hover:bg-muted has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring @max-[20rem]:px-1.5 sm:px-3"
          >
            <input
              className="sr-only"
              type="radio"
              name="agent-scope"
              checked={scope === label}
              onChange={() => onChange({ ...filter, scope: label })}
            />
            {t(label)}
            <span aria-hidden className="text-xs tabular-nums opacity-80 @max-[24rem]:hidden">
              {loading ? '–' : groups[label].length}
            </span>
          </label>
        ))}
      </fieldset>
      {tags.size > 0 && (
        <SelectField
          aria-label={t('技能标签')}
          className="h-9 w-fit max-w-28 rounded-full px-2 sm:max-w-44 sm:px-3"
          emptyLabel={t('全部标签')}
          value={tag}
          onValueChange={(tag) => onChange({ ...filter, tag })}
        >
          {[...tags]
            .sort((a, b) => a.localeCompare(b, locale()))
            .map((label) => (
              <SelectItem key={label} value={label}>
                {label}
              </SelectItem>
            ))}
        </SelectField>
      )}
      <span role="status" className="sr-only">
        {!loading && t('找到 {{count}} 个智能体', { count: groups[scope].length })}
      </span>
    </search>
  )
}
