import { Loading, Skeleton } from '@/components/ui/skeleton'
import { TableBody, TableCell, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

const widths = ['w-11/12', 'w-3/4', 'w-4/5', 'w-2/3', 'w-1/2']

export function LoadingRows({
  columns,
  visibility,
}: {
  columns: string[]
  visibility?: Record<string, string>
}) {
  return (
    <TableBody aria-busy="true" aria-hidden="true" inert>
      {Array.from({ length: 10 }, (_, i) => (
        <TableRow key={i}>
          {columns.map((column, j) => (
            <TableCell
              key={column}
              className={cn(
                visibility ? 'py-3 @3xl/content:px-4' : 'px-3 py-3',
                visibility?.[column],
              )}
            >
              {column === 'name' ? (
                <div className="flex items-center gap-3">
                  <Skeleton className="size-9 shrink-0 rounded-full @max-sm/content:hidden" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="w-2/5" />
                    <Skeleton className="h-2.5 w-3/4" />
                  </div>
                </div>
              ) : (
                <div className="flex h-5 items-center">
                  <Skeleton
                    className={
                      column === 'select'
                        ? 'size-4 rounded-sm'
                        : widths[(i + j * 2) % widths.length]
                    }
                  />
                </div>
              )}
            </TableCell>
          ))}
        </TableRow>
      ))}
    </TableBody>
  )
}

export function LoadingPagination({ label }: { label: string }) {
  return (
    <Loading label={label} className="flex h-8 items-center justify-between gap-4">
      <Skeleton className="w-20" />
      <Skeleton className="h-8 w-40 rounded-full" />
    </Loading>
  )
}
