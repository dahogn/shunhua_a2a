import { useT } from '@/i18n'
import { useState } from 'react'
import { Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Participant } from './model'

type Selection = { people: Map<string, Participant>; select: (id: string) => void }
export function SearchNodes({ people, select }: Selection) {
  const t = useT()
  const [query, search] = useState<string>()
  const results = [...people.values()].filter((n) =>
    n.name.toLowerCase().includes(query?.trim().toLowerCase() ?? ''),
  )
  function choose(id: string) {
    select(id)
    search(undefined)
  }
  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) search(undefined)
      }}
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('搜索节点')}
        title={t('搜索节点')}
        onClick={() => search(query === undefined ? '' : undefined)}
      >
        <Search />
      </Button>
      {query !== undefined && (
        <div className="absolute top-full right-0 z-20 mt-1 w-64 rounded-xl border bg-popover p-1.5 text-sm shadow-md">
          <div className="flex items-center border-b pl-2">
            <input
              autoFocus
              type="text"
              placeholder={t('搜索节点')}
              aria-label={t('节点名称')}
              value={query}
              className="min-w-0 flex-1 outline-none"
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  search(undefined)
                }
                if (e.key === 'Enter' && results.length) choose(results[0].id)
              }}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('关闭搜索')}
              onClick={() => search(undefined)}
            >
              <X />
            </Button>
          </div>
          <div className="max-h-60 overflow-auto pt-1">
            {results.map((n) => (
              <button
                key={n.id}
                className="flex w-full items-center gap-2 rounded-md px-2 py-2 hover:bg-muted"
                onClick={() => choose(n.id)}
              >
                <span className="truncate">{n.name}</span>
                <span className="ms-auto shrink-0 text-xs text-muted-foreground">{t(n.role)}</span>
              </button>
            ))}
            {!results.length && <p className="p-2 text-muted-foreground">{t('未找到节点')}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
