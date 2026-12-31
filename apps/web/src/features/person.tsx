import type { Profile } from '@shunhua/contracts'

export function Person({ user, compact }: { user: Profile; compact?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-full bg-blue-100 text-sm font-semibold text-blue-900 dark:bg-blue-950 dark:text-blue-200"
      >
        {Array.from(user.name)[0]}
      </span>
      <span
        className={
          compact
            ? 'min-w-0 text-sm max-md:hidden group-data-[rail=true]/sidebar:hidden'
            : 'min-w-0 text-sm'
        }
      >
        <span className="block truncate font-medium">{user.name}</span>
        <span className="block truncate text-xs text-muted-foreground" title={user.email}>
          {user.email}
        </span>
      </span>
    </span>
  )
}
