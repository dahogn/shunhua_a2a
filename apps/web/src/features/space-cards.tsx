import { useState, type ReactNode } from 'react'
import { ArrowRight, Bot, ChevronDown, Clock3, KeyRound, LockKeyhole } from 'lucide-react'
import type { JoinedSpace, ListedSpace } from '@shunhua/contracts'
import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { nameHash } from '@/lib/utils'
import { catalogAddress } from './gateway-commands'

const roles = { ADMIN: '管理员', MEMBER: '普通成员' } as const
const tones = [
  'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
  'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200',
  'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200',
  'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200',
  'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
]

type Space = JoinedSpace | ListedSpace

function SpaceTitle({ space, children }: { space: Space; children?: ReactNode }) {
  const t = useT()
  const tone = tones[nameHash(space.name) % tones.length]
  const role = 'role' in space ? space.role : null
  return (
    <header className="flex w-full min-w-0 items-center gap-3.5 @min-[52rem]/joined:flex-1">
      <span
        aria-hidden
        className={
          'relative isolate grid size-11 shrink-0 place-items-center rounded-xl bg-linear-to-br from-white/35 to-transparent text-lg font-semibold before:absolute before:inset-0 before:-z-10 before:-rotate-8 before:rounded-xl before:bg-current/10 dark:from-white/5 ' +
          tone
        }
      >
        {Array.from(space.name)[0]}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="font-semibold wrap-anywhere">{space.name}</h3>
          {role && role !== 'OWNER' && (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {t(roles[role])}
            </span>
          )}
          {'listed' in space && !space.listed && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <LockKeyhole className="size-3" aria-hidden />
              {t('仅限邀请')}
            </span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          <span className="max-w-full truncate" title={space.ownerName ?? undefined}>
            {t('所有者')} <span className="text-foreground/85">{space.ownerName ?? t('未知')}</span>
            {role === 'OWNER' && t('（你）')}
          </span>
          {role && (
            <>
              <span aria-hidden>·</span>
              <AgentCount space={space} />
            </>
          )}
        </div>
      </div>
      {children}
    </header>
  )
}

function AgentCount({ space }: { space: Space }) {
  const t = useT()
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 tabular-nums"
      title={'role' in space ? t('你在目录中可见的智能体') : t('加入后默认可见的智能体')}
    >
      <Bot className="size-[1.2em] text-muted-foreground" aria-hidden />
      {t('{{count}} 个智能体', { count: space.agentCount })}
    </span>
  )
}

const card =
  'min-w-0 rounded-[1.35rem] border bg-card p-5 transition-[border-color,box-shadow] hover:border-foreground/20 hover:shadow-sm focus-within:border-foreground/25'

export function PublicSpaceCard({ space, children }: { space: ListedSpace; children: ReactNode }) {
  const t = useT()
  return (
    <article className={card + ' flex h-full flex-col gap-3.5'}>
      <SpaceTitle space={space}>
        {space.request &&
          (space.request.rejected ? (
            <span className="text-xs text-muted-foreground">{t('未通过')}</span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs text-amber-800 dark:text-amber-300">
              <Clock3 className="size-3.5" aria-hidden />
              {t('待审核')}
            </span>
          ))}
      </SpaceTitle>
      {space.description && (
        <p className="text-sm leading-6 wrap-anywhere text-muted-foreground">{space.description}</p>
      )}
      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
        <AgentCount space={space} />
        {children}
      </footer>
    </article>
  )
}

type JoinedProps = { spaces: JoinedSpace[]; open: (id: string) => void }

function JoinedCard({ space, open }: { space: JoinedSpace; open: JoinedProps['open'] }) {
  const t = useT()
  const url = catalogAddress(space.id)
  return (
    <article className={card + ' @container/joined flex h-full flex-wrap items-center gap-4'}>
      <SpaceTitle space={space}>
        <Button variant="ghost" size="sm" onClick={() => open(space.id)}>
          {t('进入空间')}
          <span className="sr-only">{space.name}</span>
          <ArrowRight aria-hidden />
        </Button>
      </SpaceTitle>
      <footer className="flex min-w-0 w-full items-center gap-1 rounded-xl bg-muted/75 py-1 pe-1 ps-3 @min-[52rem]:w-[48%]">
        <code className="min-w-0 flex-1 text-[11px] tracking-tight text-balance wrap-anywhere select-all @min-[29rem]:text-xs">
          {url}
        </code>
        <CopyButton value={url} label={t('「{{name}}」的 A2A 目录地址', { name: space.name })} />
      </footer>
    </article>
  )
}

export function JoinedSpaces({ spaces, open }: JoinedProps) {
  const t = useT()
  const [expanded, expand] = useState(false)
  return (
    <section>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          {t('已加入')}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {spaces.length}
          </span>
        </h2>
        <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <KeyRound className="size-3.5" aria-hidden />
          {t('访问 A2A 目录时，请使用对应空间的 API Key。')}
        </p>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,25rem),1fr))] gap-4">
        {(expanded ? spaces : spaces.slice(0, 4)).map((space) => (
          <li key={space.id} className="min-w-0">
            <JoinedCard space={space} open={open} />
          </li>
        ))}
      </ul>
      {spaces.length > 4 && (
        <Button
          className="mx-auto mt-2 flex text-muted-foreground"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          {expanded ? t('收起') : t('查看全部已加入空间')}
          <ChevronDown className={expanded ? 'rotate-180' : undefined} aria-hidden />
        </Button>
      )}
    </section>
  )
}
