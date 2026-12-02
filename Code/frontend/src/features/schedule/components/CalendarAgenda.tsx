import { CheckCircle2, Clock } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  agendaRows,
  formatDay,
  weekdayLabel,
  type AgendaRow,
  type CompletableSession,
  type DayLayout,
} from '../calendarTime'
import type { ProposedSession } from '../types'

interface CalendarAgendaProps {
  layouts: DayLayout[]
  conflictSessionIds: Set<number>
  isBusy?: boolean
  /** Only PROPOSED sessions can be opened for editing. */
  onSelectSession: (session: ProposedSession) => void
  /** Only CONFIRMED sessions that carry a valid `version` can be completed. */
  onCompleteSession?: (session: CompletableSession) => void
}

const BADGE_VARIANT = {
  fixed: 'neutral',
  groupEvent: 'neutral',
  proposed: 'proposed',
  committed: 'confirmed',
} as const

function RowBody({ row }: { row: AgendaRow }) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant={BADGE_VARIANT[row.kind]}>{row.label}</Badge>
        {row.tag && <span className="text-xs font-medium text-muted-foreground">{row.tag}</span>}
        <span className="font-semibold text-foreground">{row.title}</span>
      </span>
      <span className="mt-1 block text-sm text-muted-foreground">
        {row.text}
        {row.continuesBefore && ' · tiếp tục từ hôm trước'}
        {row.continuesAfter && ' · tiếp tục sang hôm sau'}
      </span>
    </>
  )
}

/**
 * Every item of every visible day as its own row, overlapping ones too. Always rendered (no hover needed), so a
 * title and an exact time are readable on touch screens. On a day that changes offset the times carry the offset
 * and the elapsed duration.
 */
export function CalendarAgenda({
  layouts,
  conflictSessionIds,
  isBusy = false,
  onSelectSession,
  onCompleteSession,
}: CalendarAgendaProps) {
  const days = layouts.filter((layout) => layout.slices.length > 0)
  if (days.length === 0) return null
  return (
    <section
      aria-labelledby="schedule-agenda-title"
      className="rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <h2 id="schedule-agenda-title" className="text-sm font-semibold text-foreground">
        Chi tiết theo ngày
      </h2>
      <div className="mt-3 space-y-4">
        {days.map((layout) => (
          <div key={layout.day}>
            <h3 className="text-sm font-semibold text-foreground">
              {weekdayLabel(layout.day)}, {formatDay(layout.day)}
            </h3>
            {layout.indicator && (
              <p className="mt-1 flex items-start gap-1.5 text-xs font-medium text-warning-soft-foreground">
                <Clock aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{layout.indicator}</span>
              </p>
            )}
            <ul className="mt-2 space-y-2">
              {agendaRows(layout).map((row) => {
                const proposed = row.proposed
                const conflict = row.sessionId !== null && conflictSessionIds.has(row.sessionId)
                const rowClass = cn(
                  'block w-full rounded-lg border bg-background px-3 py-2 text-left',
                  conflict ? 'border-destructive ring-2 ring-destructive' : 'border-border',
                )
                return (
                  <li key={row.key}>
                    {proposed ? (
                      <button
                        type="button"
                        onClick={() => onSelectSession(proposed)}
                        className={cn(
                          rowClass,
                          'cursor-pointer hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        )}
                      >
                        <RowBody row={row} />
                        <span className="mt-1 block text-xs font-medium text-primary">
                          Bấm để sửa giờ
                        </span>
                      </button>
                    ) : (
                      <div
                        className={cn(
                          rowClass,
                          'flex flex-wrap items-center justify-between gap-2',
                        )}
                      >
                        <div>
                          <RowBody row={row} />
                          {!row.completable && (
                            <span className="mt-1 block text-xs text-muted-foreground">
                              Chỉ đọc
                            </span>
                          )}
                        </div>
                        {row.completable && onCompleteSession && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-9"
                            disabled={isBusy}
                            onClick={() => onCompleteSession(row.completable!)}
                          >
                            <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                            Hoàn thành phiên
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
