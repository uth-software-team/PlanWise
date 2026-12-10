import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Calendar as CalendarIcon,
  CalendarClock,
  Clock,
  Lock,
  Plus,
  Sparkles,
  Users,
} from 'lucide-react'
import { civilDateOf, type CivilDate } from '@/features/groups/availability'
import { cn } from '@/lib/utils'
import {
  GRID_START_MIN,
  KIND_LABELS,
  formatDay,
  wallMinutes,
  weekdayLabel,
  type DayLayout,
  type DaySlice,
  type ViewMode,
} from '../calendarTime'
import type { CalendarFixedEvent, CommittedSession, ProposedSession } from '../types'

interface CalendarGridProps {
  viewMode: ViewMode
  /** One layout per visible civil day of the account zone (see `buildDayLayouts`). */
  layouts: DayLayout[]
  /** Today in the account zone, or null while it is not known. */
  todayDay: CivilDate | null
  /** Account zone, used for the current-time line; null while it is not known. */
  zone: string | null
  /** Short offset of the account zone, e.g. `GMT+7`. */
  zoneLabel: string
  /** Show "no sessions" only when the calendar loaded successfully; otherwise render the empty grid. */
  showEmptyState: boolean
  conflictSessionIds: Set<number>
  /** E2: selected draft session IDs (unselected drafts are dimmed). */
  selectedSessionIds?: number[]
  onSelectSession: (session: ProposedSession) => void
  onSelectCommittedSession?: (session: CommittedSession) => void
  onSelectFixedEvent?: (event: CalendarFixedEvent) => void
  onSelectEmptySlot?: (day: CivilDate, hour: number) => void
  onOpenManualCreate?: () => void
}

const START_HOUR = 6
const END_HOUR = 23
const HOUR_HEIGHT = 56 // px per hour

const KIND_CLASS = {
  fixed: 'border border-border bg-muted text-foreground',
  groupEvent: 'border border-primary/40 bg-accent text-accent-foreground',
  proposed:
    'border-2 border-dashed border-warning-border bg-warning-soft text-warning-soft-foreground hover:bg-warning-border/30',
  committed: 'border border-success-border bg-success-soft text-success-soft-foreground',
} as const

function KindIcon({ kind }: { kind: DaySlice['item']['kind'] }) {
  if (kind === 'fixed') return <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  if (kind === 'groupEvent')
    return <Users className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
  if (kind === 'proposed') {
    return <Sparkles className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
  }
  return <Lock className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />
}

/** The current time, refreshed every minute while the grid is shown. */
function useMinuteClock(): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  return nowMs
}

/** Red line across today's column at the current wall-clock time; nothing outside the 06:00–24:00 grid. */
function NowLine({ minutes }: { minutes: number }) {
  if (minutes < GRID_START_MIN) return null
  const top = ((minutes - GRID_START_MIN) / 60) * HOUR_HEIGHT
  return (
    <div
      aria-hidden="true"
      data-testid="now-line"
      className="pointer-events-none absolute right-0 left-0 z-20 h-0.5 bg-destructive"
      style={{ top: `${top}px` }}
    >
      <span className="absolute -top-[3px] -left-1 size-2 rounded-full bg-destructive" />
    </div>
  )
}

function readOnlyTitle(slice: DaySlice, readOnly: string): string {
  const label = KIND_LABELS[slice.item.kind]
  return `${label}${slice.item.tag ? ` · ${slice.item.tag}` : ''} (${readOnly}): ${slice.item.title}, ${slice.agendaText}`
}

export function CalendarGrid({
  viewMode,
  layouts,
  todayDay,
  zone,
  zoneLabel,
  showEmptyState,
  conflictSessionIds,
  selectedSessionIds,
  onSelectSession,
  onSelectCommittedSession,
  onSelectFixedEvent,
  onSelectEmptySlot,
  onOpenManualCreate,
}: CalendarGridProps) {
  const { t } = useTranslation()
  const nowMs = useMinuteClock()
  const hours = Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, i) => START_HOUR + i)
  const columns =
    viewMode === 'week' ? 'grid-cols-[64px_repeat(7,minmax(0,1fr))]' : 'grid-cols-[64px_1fr]'
  const hasItems = layouts.some((layout) => layout.slices.length > 0)
  const hasOutside = layouts.some((layout) => layout.slices.some((slice) => slice.outside))
  const selectedSet = selectedSessionIds ? new Set(selectedSessionIds) : null

  if (!hasItems && showEmptyState) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card px-6 py-16 text-center">
        <div className="rounded-full bg-accent p-3 text-primary">
          <CalendarIcon aria-hidden="true" className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-base font-semibold text-foreground">{t('schedule.emptyTitle')}</h3>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">{t('schedule.gridEmptyDesc')}</p>
        {onOpenManualCreate && (
          <button
            type="button"
            onClick={onOpenManualCreate}
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Plus aria-hidden="true" className="h-4 w-4 text-primary" />
            {t('schedule.manualCta')}
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs">
      <div className={cn('min-w-[720px]', viewMode === 'day' && 'min-w-full')}>
        {/* Header row */}
        <div className={cn('grid border-b border-border bg-muted/80', columns)}>
          <div className="sticky left-0 z-30 border-r border-border bg-muted px-2 py-3 text-center text-xs font-medium text-muted-foreground">
            {zoneLabel}
          </div>
          {layouts.map((layout) => {
            const isToday = layout.day === todayDay
            return (
              <div
                key={layout.day}
                className={cn(
                  'border-r border-border px-3 py-2.5 text-center last:border-r-0',
                  isToday && 'bg-accent/60',
                )}
              >
                <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {weekdayLabel(layout.day)}
                </div>
                <div
                  className={cn(
                    'mx-auto mt-1 flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold',
                    isToday ? 'bg-primary text-primary-foreground' : 'text-foreground',
                  )}
                >
                  {Number(layout.day.slice(8, 10))}
                </div>
                {layout.indicator && (
                  <div
                    title={layout.indicator}
                    className="mt-1 inline-flex items-center gap-1 rounded-full border border-warning-border bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning-soft-foreground"
                  >
                    <Clock aria-hidden="true" className="h-3 w-3" />
                    <span>{t('schedule.dst.badge')}</span>
                    <span className="sr-only">{layout.indicator}</span>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Items before 06:00: always visible with title and time (also on touch screens) */}
        {hasOutside && (
          <div
            role="group"
            aria-label={t('schedule.outsideGroup')}
            className={cn('grid border-b border-border bg-muted/30', columns)}
          >
            <div className="sticky left-0 z-30 border-r border-border bg-muted px-1.5 py-2 text-center text-[11px] font-medium text-muted-foreground">
              {t('schedule.outsideLabel')}
            </div>
            {layouts.map((layout) => (
              <div
                key={layout.day}
                className="space-y-1 border-r border-border p-1 last:border-r-0"
              >
                {layout.slices
                  .filter((slice) => slice.outside)
                  .map((slice) => {
                    const proposed = slice.item.proposed
                    const committed = slice.item.committed
                    const fixedEvent = slice.item.fixedEvent
                    const isUnselectedProposed =
                      proposed !== null &&
                      selectedSet !== null &&
                      !selectedSet.has(proposed.sessionId)
                    const chip = (
                      <>
                        <span className="flex items-center gap-1 font-semibold leading-tight">
                          <KindIcon kind={slice.item.kind} />
                          <span className="wrap-break-word">{slice.item.title}</span>
                        </span>
                        <span className="block wrap-break-word opacity-80">{slice.agendaText}</span>
                      </>
                    )
                    const chipClass = cn(
                      'block w-full rounded-md px-1.5 py-1 text-left text-[11px]',
                      KIND_CLASS[slice.item.kind],
                      isUnselectedProposed && 'opacity-55',
                    )
                    if (proposed) {
                      return (
                        <button
                          key={slice.key}
                          type="button"
                          onClick={() => onSelectSession(proposed)}
                          aria-label={`${KIND_LABELS.proposed}: ${slice.item.title}, ${slice.agendaText}`}
                          className={cn(
                            chipClass,
                            'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          )}
                        >
                          {chip}
                        </button>
                      )
                    }
                    if (committed && committed.status === 'CONFIRMED' && onSelectCommittedSession) {
                      return (
                        <button
                          key={slice.key}
                          type="button"
                          onClick={() => onSelectCommittedSession(committed)}
                          aria-label={`${KIND_LABELS.committed}: ${slice.item.title}, ${slice.agendaText}`}
                          className={cn(
                            chipClass,
                            'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          )}
                        >
                          {chip}
                        </button>
                      )
                    }
                    if (fixedEvent && onSelectFixedEvent) {
                      return (
                        <button
                          key={slice.key}
                          type="button"
                          onClick={() => onSelectFixedEvent(fixedEvent)}
                          aria-label={`${KIND_LABELS.fixed}: ${slice.item.title}, ${slice.agendaText}`}
                          className={cn(
                            chipClass,
                            'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          )}
                        >
                          {chip}
                        </button>
                      )
                    }
                    return (
                      <div
                        key={slice.key}
                        className={chipClass}
                        title={readOnlyTitle(slice, t('schedule.readOnlyLower'))}
                      >
                        {chip}
                      </div>
                    )
                  })}
              </div>
            ))}
          </div>
        )}

        {/* Time grid */}
        <div
          className={cn('relative grid', columns)}
          style={{ height: `${hours.length * HOUR_HEIGHT}px` }}
        >
          {/* Hour labels column: sticky when the week scrolls sideways (opaque card + the same muted tint) */}
          <div className="sticky left-0 z-30 border-r border-border bg-card">
            <div className="bg-muted/40">
              {hours.map((h) => (
                <div
                  key={h}
                  style={{ height: `${HOUR_HEIGHT}px` }}
                  className="relative border-b border-border/60 pr-2 text-right text-[11px] font-medium text-muted-foreground"
                >
                  <span className="-top-2 relative">{`${String(h).padStart(2, '0')}:00`}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Day columns */}
          {layouts.map((layout) => (
            <div key={layout.day} className="relative border-r border-border last:border-r-0">
              {hours.map((h) =>
                onSelectEmptySlot ? (
                  <button
                    key={h}
                    type="button"
                    onClick={() => onSelectEmptySlot(layout.day, h)}
                    tabIndex={-1}
                    aria-hidden="true"
                    title={t('schedule.bookAt', {
                      day: formatDay(layout.day),
                      time: `${String(h).padStart(2, '0')}:00`,
                    })}
                    style={{ height: `${HOUR_HEIGHT}px` }}
                    className="block w-full border-b border-border/60 text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                ) : (
                  <div
                    key={h}
                    style={{ height: `${HOUR_HEIGHT}px` }}
                    className="border-b border-border/60"
                  />
                ),
              )}

              {zone !== null && layout.day === civilDateOf(nowMs, zone) && (
                <NowLine minutes={wallMinutes(nowMs, zone)} />
              )}

              {layout.slices.map((slice) => {
                const block = slice.grid
                if (block === null) return null
                const laneWidthPct = 100 / Math.max(1, slice.laneCount)
                const style = {
                  top: `${(block.topMin / 60) * HOUR_HEIGHT}px`,
                  height: `${Math.max(28, (block.heightMin / 60) * HOUR_HEIGHT)}px`,
                  left: `calc(${slice.lane * laneWidthPct}% + 3px)`,
                  width: `calc(${laneWidthPct}% - 6px)`,
                }
                const item = slice.item
                const hasConflict =
                  item.sessionId !== null && conflictSessionIds.has(item.sessionId)
                const isUnselectedProposed =
                  item.proposed !== null &&
                  selectedSet !== null &&
                  !selectedSet.has(item.proposed.sessionId)
                const baseClass = cn(
                  'absolute flex flex-col overflow-hidden rounded-lg px-2 py-1.5 text-left text-xs shadow-xs',
                  slice.laneCount > 1 && viewMode === 'week'
                    ? 'justify-start px-1'
                    : 'justify-between',
                  item.kind === 'fixed' ? 'z-0' : 'z-10',
                  KIND_CLASS[item.kind],
                  isUnselectedProposed && 'opacity-55',
                  hasConflict &&
                    'ring-2 ring-destructive border-destructive bg-destructive-soft text-destructive-soft-foreground',
                )
                // Side-by-side blocks in a week are narrow: no icon or tag, a wrapped title and a time that may wrap.
                const narrow = viewMode === 'week' && slice.laneCount > 1
                const content = narrow ? (
                  <>
                    <div className="line-clamp-3 text-[11px] leading-tight font-semibold wrap-anywhere">
                      {item.title}
                    </div>
                    <div className="mt-0.5 text-[10px] leading-tight wrap-anywhere">
                      {slice.ambiguous && (
                        <Clock aria-hidden="true" className="mr-0.5 inline h-3 w-3 text-warning" />
                      )}
                      {slice.gridText}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-1 font-semibold leading-tight">
                      <span className="truncate">{item.title}</span>
                      <KindIcon kind={item.kind} />
                    </div>
                    <div className="flex items-center gap-1 text-[11px] opacity-80">
                      {slice.ambiguous && (
                        <Clock aria-hidden="true" className="h-3 w-3 shrink-0 text-warning" />
                      )}
                      <span className="truncate">
                        {slice.gridText}
                        {item.kind === 'fixed' ? ` · ${item.tag}` : ''}
                      </span>
                    </div>
                  </>
                )

                if (item.proposed !== null) {
                  const proposed = item.proposed
                  return (
                    <button
                      key={slice.key}
                      type="button"
                      onClick={() => onSelectSession(proposed)}
                      style={style}
                      aria-label={`${KIND_LABELS.proposed}: ${item.title}, ${slice.agendaText}`}
                      className={cn(
                        baseClass,
                        'cursor-pointer transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      )}
                    >
                      {content}
                    </button>
                  )
                }

                if (
                  item.committed !== null &&
                  item.committed.status === 'CONFIRMED' &&
                  onSelectCommittedSession
                ) {
                  const committed = item.committed
                  return (
                    <button
                      key={slice.key}
                      type="button"
                      onClick={() => onSelectCommittedSession(committed)}
                      style={style}
                      aria-label={`${KIND_LABELS.committed}: ${item.title}, ${slice.agendaText}`}
                      className={cn(
                        baseClass,
                        'cursor-pointer transition-all hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      )}
                    >
                      {content}
                    </button>
                  )
                }

                if (item.fixedEvent !== null && onSelectFixedEvent) {
                  const fixedEvent = item.fixedEvent
                  return (
                    <button
                      key={slice.key}
                      type="button"
                      onClick={() => onSelectFixedEvent(fixedEvent)}
                      style={style}
                      aria-label={`${KIND_LABELS.fixed}: ${item.title}, ${slice.agendaText}`}
                      className={cn(
                        baseClass,
                        'cursor-pointer transition-all hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      )}
                    >
                      {content}
                    </button>
                  )
                }

                return (
                  <div
                    key={slice.key}
                    style={style}
                    title={readOnlyTitle(slice, t('schedule.readOnlyLower'))}
                    className={baseClass}
                  >
                    {content}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
