import * as Popover from '@radix-ui/react-popover'
import { useT } from '@/i18n'
import { ChangeView } from '../changes'
import type { changeMarkers } from './histogram'
import { clock } from './time'

type Props = {
  markers: ReturnType<typeof changeMarkers>
  until: number
  pause: () => void
}

export function ChangeMarkers({ markers, until, pause }: Props) {
  const t = useT()
  return markers.map(({ x, items }) => {
    const first = items[0]
    const title = t('{{count}} 次智能体变更', { count: items.length })
    return (
      <Popover.Root key={first.id} onOpenChange={(open) => open && pause()}>
        <Popover.Trigger
          className="group absolute bottom-6 z-10 grid size-5 -translate-x-1/2 translate-y-1/2 cursor-pointer place-items-center rounded-sm focus-visible:outline-ring"
          style={{ left: x }}
          aria-label={title + ' · ' + clock(Date.parse(first.detectedAt), 0)}
          title={items.length > 1 ? title : title + ' · ' + first.targetName}
        >
          <span className="size-2.5 rotate-45 rounded-[2px] border border-background bg-amber-600 group-hover:scale-125 group-data-[state=open]:scale-125 dark:bg-amber-400" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="top"
            sideOffset={6}
            collisionPadding={12}
            aria-label={t('智能体变更')}
            className="z-50 max-h-[min(55vh,var(--radix-popover-content-available-height))] w-96 divide-y overflow-y-auto overscroll-contain rounded-xl border bg-popover px-4 text-sm text-popover-foreground shadow-lg"
          >
            {items.toReversed().map((change) => (
              <section key={change.id} className="space-y-1.5 py-3">
                <h3 className="font-medium [overflow-wrap:anywhere]">{change.targetName}</h3>
                <ChangeView change={change} at={Math.max(until, Date.parse(change.detectedAt))} />
              </section>
            ))}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    )
  })
}
