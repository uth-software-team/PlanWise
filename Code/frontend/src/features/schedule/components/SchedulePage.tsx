import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Sparkles,
  AlertCircle,
  AlertTriangle,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/layout/PageHeader'
import { reloadCurrentUser, useCurrentUser } from '@/features/auth/session'
import { getFixedEvent } from '@/features/availability/api/availabilityApi'
import { PersonalEventDialog } from '@/features/availability/components/PersonalEventDialog'
import type { FixedEventResponse } from '@/features/availability/types'
import { addDays, civilDateOf, type CivilDate } from '@/features/groups/availability'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { formatTaskDateTime } from '@/features/tasks/taskTime'
import { getAuthToken } from '@/lib/apiClient'
import { fromZonedLocalInput } from '@/lib/zoned-time'
import {
  INITIAL_SCHEDULE_STATE,
  createScheduleController,
  deriveScheduleView,
  formatConflictReason,
  formatSessionWarning,
  type ScheduleState,
} from '../api/scheduleApi'
import {
  buildDayLayouts,
  buildItems,
  formatDay,
  resolveZoneState,
  visibleDays,
  visibleWindow,
  zoneOffsetLabel,
  type CompletableSession,
  type ViewMode,
} from '../calendarTime'
import type {
  CalendarFixedEvent,
  CommittedSession,
  GenerateScheduleRequest,
  ProposedSession,
} from '../types'
import { CalendarAgenda } from './CalendarAgenda'
import { CalendarGrid } from './CalendarGrid'
import { CommittedSessionDialog } from './CommittedSessionDialog'
import { EditSessionModal } from './EditSessionModal'
import { GenerateScheduleModal } from './GenerateScheduleModal'
import { ManualScheduleDialog } from './ManualScheduleDialog'
import { ProposalReviewBar } from './ProposalReviewBar'
import { SchedulingSetupCard } from './SchedulingSetupCard'

/**
 * A week of seven columns does not fit next to the sidebar below `lg` (phones and portrait tablets):
 * start on the day view there; the week view stays one click away (sticky hour column, RESP-02).
 */
function defaultViewMode(): ViewMode {
  return typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1023px)').matches
    ? 'day'
    : 'week'
}

export function SchedulePage() {
  const { t } = useTranslation()
  const [viewMode, setViewMode] = useState<ViewMode>(defaultViewMode)
  // The civil day (account zone) the view is anchored on; null = today.
  const [anchorDay, setAnchorDay] = useState<CivilDate | null>(null)
  const [now, setNow] = useState<number>(() => Date.now())
  const [retryNonce, setRetryNonce] = useState(0)

  // Server data, errors and busy state live in the controller (bound to the current account).
  const [schedule, setSchedule] = useState<ScheduleState>(INITIAL_SCHEDULE_STATE)

  // Interactive modals (UI only)
  const pageSectionRef = useRef<HTMLElement | null>(null)
  const [isGenerateOpen, setIsGenerateOpen] = useState<boolean>(false)
  const [generateKey, setGenerateKey] = useState(0)
  const [selectedSession, setSelectedSession] = useState<ProposedSession | null>(null)
  const [selectedCommitted, setSelectedCommitted] = useState<CommittedSession | null>(null)
  const [manualSlot, setManualSlot] = useState<{ startIso: string; endIso: string } | null>(null)
  const [personalEventModal, setPersonalEventModal] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    event: FixedEventResponse | null
    occurrenceKey: string | null
    initialStartIso?: string
    initialEndIso?: string
  }>({ open: false, mode: 'create', event: null, occurrenceKey: null })
  const [eventLoadError, setEventLoadError] = useState<string | null>(null)

  const controller = useMemo(
    () =>
      createScheduleController(setSchedule, {
        // Another account (this tab or another one): close everything that belonged to the previous one.
        onAccountChange() {
          setSelectedSession(null)
          setSelectedCommitted(null)
          setManualSlot(null)
          setPersonalEventModal({ open: false, mode: 'create', event: null, occurrenceKey: null })
          setEventLoadError(null)
          setIsGenerateOpen(false)
        },
      }),
    [],
  )
  const view = useMemo(() => deriveScheduleView(schedule), [schedule])
  const activeProposal = schedule.proposal
  // QA BUG-02: a PROPOSED session is always shown as it is in the proposal on screen; after a reload it gets the
  // fresh times, and when it is no longer in the proposal the form closes (the error then shows on the page).
  const shownSession =
    selectedSession === null || selectedSession.status !== 'PROPOSED'
      ? selectedSession
      : (activeProposal?.sessions.find((s) => s.sessionId === selectedSession.sessionId) ?? null)

  // The account zone decides every day, hour and query boundary; the browser zone is never used. Calendar is
  // requested only once the profile is ready (`zone` is null while it loads or failed).
  const current = useCurrentUser()
  const zoneState = useMemo(() => resolveZoneState(current), [current])
  const zone = zoneState.kind === 'zone' ? zoneState.zone : null

  useEffect(() => {
    // Token replaced or removed in another tab (storage.clear() has key === null).
    function onStorage() {
      void controller.syncWithStorage().done
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [controller])

  const todayDay = useMemo(() => (zone === null ? null : civilDateOf(now, zone)), [zone, now])
  const effectiveDay = anchorDay ?? todayDay
  const days = useMemo(
    () => (effectiveDay === null ? [] : visibleDays(effectiveDay, viewMode)),
    [effectiveDay, viewMode],
  )
  const queryWindow = useMemo(
    () => (zone === null || days.length === 0 ? null : visibleWindow(days, zone)),
    [zone, days],
  )

  useEffect(() => {
    // Deferred so the effect itself never sets state synchronously. No zone or no window: no valid range, so no
    // Calendar request is possible (Refresh and account sync do nothing either).
    void Promise.resolve().then(() => {
      if (zone === null || queryWindow === null) {
        controller.clearRange()
        return undefined
      }
      return controller.setRange(queryWindow.startIso, queryWindow.endIso, zone)
    })
  }, [controller, zone, queryWindow, retryNonce])

  const items = useMemo(() => buildItems(view.fixedEvents, view.sessions, view.groupEvents), [view])
  const layouts = useMemo(
    () => (zone === null ? [] : buildDayLayouts(items, days, zone)),
    [items, days, zone],
  )
  const zoneLabel =
    zone !== null && queryWindow !== null
      ? zoneOffsetLabel(zone, Date.parse(queryWindow.startIso))
      : ''

  const conflictSessionIds = useMemo(() => {
    const ids = new Set<number>()
    for (const c of schedule.conflicts) {
      if (c.sessionId !== null) ids.add(c.sessionId)
    }
    for (const c of view.calendarConflicts) {
      ids.add(c.sessionId)
    }
    return ids
  }, [schedule.conflicts, view.calendarConflicts])

  const committedSessionById = useMemo(() => {
    const map = new Map<number, { taskTitle: string; startAt: string; endAt: string }>()
    if (schedule.calendar.status === 'ready') {
      for (const session of schedule.calendar.sessions) {
        map.set(session.sessionId, {
          taskTitle: session.taskTitle,
          startAt: session.startAt,
          endAt: session.endAt,
        })
      }
    }
    return map
  }, [schedule.calendar])

  function handleNavigate(direction: -1 | 0 | 1) {
    if (direction === 0) {
      setAnchorDay(null)
      setNow(Date.now())
      return
    }
    if (effectiveDay === null) return
    setAnchorDay(addDays(effectiveDay, direction * (viewMode === 'week' ? 7 : 1)))
  }

  /**
   * Retry (profile failed, or Calendar answered in another zone or none): drop the stored range and zone and every
   * pending Calendar request right now, then reload the profile. `reloadCurrentUser()` returns at once and the new
   * profile arrives later, so Calendar is NOT requested here: the page waits (no zone), and when the profile is
   * ready the effect above computes the range from its latest zone and requests Calendar once.
   */
  function handleRetry() {
    controller.clearRange()
    setSelectedSession(null)
    reloadCurrentUser()
    setRetryNonce((n) => n + 1)
  }

  // Each handler only closes its modal when the action succeeded for the account that started it.
  async function handleGenerate(req: GenerateScheduleRequest) {
    if (await controller.generate(req)) setIsGenerateOpen(false)
  }

  async function handleEditSession(
    sessionId: number,
    startAtIso: string,
    endAtIso: string,
    batchVersion: number,
  ) {
    if (await controller.editSession(sessionId, startAtIso, endAtIso, batchVersion)) {
      setSelectedSession(null)
    }
  }

  async function handleDeleteSession(sessionId: number, batchVersion: number) {
    if (await controller.deleteSession(sessionId, batchVersion)) setSelectedSession(null)
  }

  function handleCompleteSession(session: CompletableSession) {
    void controller.requestCompleteSession(session)
  }

  function openManualForDefaultSlot() {
    if (zone === null) return
    const nextHourMs = Math.ceil((Date.now() + 60_000) / 3_600_000) * 3_600_000
    setManualSlot({
      startIso: new Date(nextHourMs).toISOString(),
      endIso: new Date(nextHourMs + 3_600_000).toISOString(),
    })
  }

  function handleSelectEmptySlot(day: CivilDate, hour: number) {
    if (zone === null) return
    const pad = (n: number) => String(n).padStart(2, '0')
    const startIso = fromZonedLocalInput(`${day}T${pad(hour)}:00`, zone)
    const endHour = Math.min(23, hour + 1)
    const endMin = hour === 23 ? 59 : 0
    const endIso = fromZonedLocalInput(`${day}T${pad(endHour)}:${pad(endMin)}`, zone)
    if (startIso && endIso) {
      setManualSlot({ startIso, endIso })
    } else {
      openManualForDefaultSlot()
    }
  }

  async function handleSelectFixedEvent(calEvent: CalendarFixedEvent) {
    setEventLoadError(null)
    const token = getAuthToken()
    try {
      const fullEvent = await getFixedEvent(calEvent.fixedEventId)
      if (getAuthToken() !== token) return
      setPersonalEventModal({
        open: true,
        mode: 'edit',
        event: fullEvent,
        occurrenceKey: calEvent.occurrenceKey ?? null,
      })
    } catch {
      if (getAuthToken() !== token) return
      setEventLoadError(t('schedulePage.khongTaiDuocChiTiet'))
    }
  }

  const shownCommitted =
    selectedCommitted === null || schedule.calendar.status !== 'ready'
      ? selectedCommitted
      : (schedule.calendar.sessions.find((s) => s.sessionId === selectedCommitted.sessionId) ??
        null)

  const calendarStatus = schedule.calendar.status
  const zoneProblem =
    schedule.calendar.status === 'zone-mismatch'
      ? t('schedulePage.mayChuTraLichTheo', {
          calendarServer: schedule.calendar.server,
          calendarRequested: schedule.calendar.requested,
        })
      : schedule.calendar.status === 'zone-unverifiable'
        ? t('schedulePage.phanHoiLichThieuMui')
        : null

  return (
    <section
      ref={pageSectionRef}
      tabIndex={-1}
      aria-labelledby="page-title"
      className="mx-auto w-full max-w-6xl space-y-6 focus:outline-none"
    >
      {/* Page header — matches PageHeader contract (UI-02). Actions are right-aligned at wide screens. */}
      <PageHeader
        eyebrow={t('schedule.eyebrow')}
        title={t('schedule.title')}
        description={t('schedule.description')}
        actions={
          <>
            <Button asChild variant="outline" size="sm" className="rounded-full">
              <Link to="/events">{t('schedulePage.suKien')}</Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              disabled={zone === null}
              onClick={openManualForDefaultSlot}
            >
              <Plus aria-hidden="true" />
              {t('schedulePage.datLichThuCong')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => void controller.refresh()}
              disabled={zone === null || calendarStatus === 'loading'}
              aria-label={t('common.reload')}
            >
              <RefreshCw
                aria-hidden="true"
                className={calendarStatus === 'loading' ? 'animate-spin' : ''}
              />
              {t('common.reload')}
            </Button>
            <Button
              variant="brand"
              type="button"
              size="sm"
              className="rounded-full"
              disabled={zone === null}
              onClick={() => {
                controller.dismiss('generateError')
                setGenerateKey((key) => key + 1)
                setIsGenerateOpen(true)
              }}
            >
              <Sparkles aria-hidden="true" />
              {t('schedule.generateCta')}
            </Button>
          </>
        }
      />

      {/* What Generate needs: active availability rules and fixed events (UI/UX audit Phase 3, 3.1) */}
      <SchedulingSetupCard />

      {/* Global Error State */}
      {(schedule.pageError || eventLoadError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div>{schedule.pageError ?? eventLoadError}</div>
        </div>
      )}

      {/* E1 Advisory Manual Save Notice & Warnings */}
      {schedule.manualNotice && (
        <div
          role="status"
          className="space-y-2 rounded-xl border border-warning-border bg-warning-soft p-4 text-sm text-warning-soft-foreground"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{schedule.manualNotice}</span>
            <button
              type="button"
              onClick={() => controller.dismiss('manualNotice')}
              className="text-xs font-medium underline hover:text-foreground"
            >
              {t('schedulePage.dong')}
            </button>
          </div>
          {schedule.manualWarnings.length > 0 && (
            <ul className="space-y-1 text-xs">
              {schedule.manualWarnings.map((w, idx) => (
                <li key={`${w.code}-${idx}`} className="flex items-start gap-1.5">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{formatSessionWarning(w)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* The profile failed: no zone, so no Calendar request and no default zone */}
      {zoneState.kind === 'profile-error' && (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div>
              {t('schedulePage.khongTaiDuocThongTin', { zoneStateMessage: zoneState.message })}
              {t('schedulePage.chuaDuocHienThiDe')}
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={handleRetry}>
            {t('schedulePage.thuLai')}
          </Button>
        </div>
      )}

      {/* Calendar answered in another zone, or in none: nothing is shown */}
      {zoneProblem && (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div>{zoneProblem}</div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={handleRetry}>
            {t('schedulePage.thuLai')}
          </Button>
        </div>
      )}

      {zoneState.kind === 'zone' && zoneState.fallback && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-warning-border bg-warning-soft p-4 text-sm text-warning-soft-foreground"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div>{t('schedulePage.taiKhoanChuaCoMui', { zoneStateZone: zoneState.zone })}</div>
        </div>
      )}

      {/* Partial load failures: the rest of the page stays usable */}
      {[
        schedule.calendar.status === 'error' ? schedule.calendar.message : null,
        schedule.proposalError,
      ].map(
        (message) =>
          message && (
            <div
              key={message}
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-warning-border bg-warning-soft p-4 text-sm text-warning-soft-foreground"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div>{message}</div>
            </div>
          ),
      )}

      {/* Active Calendar Conflicts from CalendarResponse.conflicts (WP-5) */}
      {zone !== null && view.calendarConflicts.length > 0 && (
        <div
          role="region"
          aria-label={t('schedulePage.xungDotLichDangHoat')}
          className="rounded-xl border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-destructive" />
            <span>
              {t('schedulePage.phatHienViewcalendarconflictsXungDot', {
                viewCalendarConflicts: view.calendarConflicts.length,
              })}
            </span>
          </div>
          {view.calendarConflictsOutdated && (
            <p className="mt-1 text-xs">
              {t('schedulePage.chuaCapNhatDuocDanh')}
              {t('schedulePage.moi')}
            </p>
          )}
          <ul className="mt-2 space-y-1.5 text-xs">
            {view.calendarConflicts.map((c) => {
              const session = committedSessionById.get(c.sessionId)
              return (
                <li
                  key={c.conflictId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive-border bg-card px-3 py-2 text-foreground"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium">
                      {session
                        ? session.taskTitle
                        : t('schedulePage.phienCsessionid', { cSessionId: c.sessionId })}
                      {session && (
                        <span className="ml-2 font-normal text-muted-foreground">
                          ({formatTaskDateTime(session.startAt, zone, '')} –{' '}
                          {formatTaskDateTime(session.endAt, zone, '')})
                        </span>
                      )}
                    </p>
                    <p className="text-muted-foreground">
                      {formatConflictReason(c.reasonCode, c.cause)}
                    </p>
                  </div>
                  <Badge variant="danger">{c.reasonCode}</Badge>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* FE-SC-03: Active Proposal Review & Conflict Resolution Bar */}
      {activeProposal && zone !== null && (
        <ProposalReviewBar
          proposal={activeProposal}
          timeZone={zone}
          selectedSessionIds={schedule.selectedSessionIds}
          replacements={schedule.replacements}
          confirmPreview={schedule.confirmPreview}
          confirmPreviewLoading={schedule.confirmPreviewLoading}
          confirmPreviewError={schedule.confirmPreviewError}
          conflicts={schedule.conflicts}
          isBusy={schedule.isBusy}
          recovery={schedule.staleRecovery}
          onToggleSession={(id) => controller.toggleDraftSessionSelection(id)}
          onRefreshPreview={() => controller.refreshConfirmPreview()}
          onRetryRecovery={() => controller.retryStaleRecovery()}
          onConfirm={async () => {
            await controller.confirm()
          }}
          onDiscard={async () => {
            await controller.discard()
          }}
        />
      )}

      {/* FE-CAL Toolbar: Date Navigation, View Switcher & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="rounded-full"
            aria-label={t('schedule.prevRange')}
            disabled={zone === null}
            onClick={() => handleNavigate(-1)}
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={zone === null}
            onClick={() => handleNavigate(0)}
          >
            {t('schedule.today')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="rounded-full"
            aria-label={t('schedule.nextRange')}
            disabled={zone === null}
            onClick={() => handleNavigate(1)}
          >
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Button>
          {days.length > 0 && zone !== null && (
            <span className="text-sm font-semibold text-foreground sm:ml-2">
              {formatDay(days[0])} – {formatDay(days[days.length - 1])}{' '}
              <span className="text-xs font-normal text-muted-foreground">
                ({zoneLabel} · {zone})
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden items-center gap-2 sm:flex" aria-label={t('schedulePage.chuGiai')}>
            <Badge variant="neutral">{t('schedulePage.suKienCoDinh')}</Badge>
            <Badge variant="proposed">{t('schedulePage.deXuat')}</Badge>
            <Badge variant="confirmed">{t('schedulePage.daChot')}</Badge>
          </div>

          {/* View switcher — aria-pressed marks the active view */}
          <div
            role="group"
            aria-label={t('schedulePage.cheDoXem')}
            className="inline-flex rounded-lg border border-border bg-muted p-0.5"
          >
            <button
              type="button"
              onClick={() => setViewMode('week')}
              aria-pressed={viewMode === 'week'}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                viewMode === 'week'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t('schedule.viewWeek')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('day')}
              aria-pressed={viewMode === 'day'}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                viewMode === 'day'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {t('schedule.viewDay')}
            </button>
          </div>
        </div>
      </div>

      {/* Waiting for the profile / Loading State / Calendar Grid */}
      {zoneState.kind === 'wait' ? (
        <div
          role="status"
          className="flex h-96 items-center justify-center rounded-xl border border-border bg-card"
        >
          <div className="flex items-center gap-2.5 text-sm font-medium text-muted-foreground">
            <RefreshCw aria-hidden="true" className="h-5 w-5 animate-spin text-primary" />
            <span>{t('schedulePage.dangTaiMuiGioTai')}</span>
          </div>
        </div>
      ) : zoneState.kind === 'profile-error' || zoneProblem ? null : view.showSpinner ? (
        <div
          role="status"
          className="flex h-96 items-center justify-center rounded-xl border border-border bg-card"
        >
          <div className="flex items-center gap-2.5 text-sm font-medium text-muted-foreground">
            <RefreshCw aria-hidden="true" className="h-5 w-5 animate-spin text-primary" />
            <span>{t('schedulePage.dangTaiLichVaDe')}</span>
          </div>
        </div>
      ) : (
        <>
          {view.pendingNote && (
            <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-primary" />
              <span>{view.pendingNote}</span>
            </div>
          )}
          <CalendarGrid
            viewMode={viewMode}
            layouts={layouts}
            todayDay={todayDay}
            zone={zone}
            zoneLabel={zoneLabel}
            showEmptyState={view.showEmptyState}
            conflictSessionIds={conflictSessionIds}
            selectedSessionIds={activeProposal ? schedule.selectedSessionIds : undefined}
            onSelectSession={(s) => {
              controller.dismiss('sessionError')
              setSelectedSession(s)
            }}
            onSelectCommittedSession={(s) => setSelectedCommitted(s)}
            onSelectFixedEvent={(e) => void handleSelectFixedEvent(e)}
            onSelectEmptySlot={handleSelectEmptySlot}
            onOpenManualCreate={openManualForDefaultSlot}
          />
          {shownSession === null && schedule.sessionError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive-border bg-destructive-soft px-3 py-2 text-sm text-destructive-soft-foreground"
            >
              <span>{schedule.sessionError}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => controller.dismiss('sessionError')}
              >
                {t('schedulePage.dong')}
              </Button>
            </div>
          )}
          <CalendarAgenda
            layouts={layouts}
            conflictSessionIds={conflictSessionIds}
            isBusy={schedule.isBusy}
            onSelectSession={(s) => {
              controller.dismiss('sessionError')
              setSelectedSession(s)
            }}
            onSelectCommittedSession={(s) => setSelectedCommitted(s)}
            onSelectFixedEvent={(e) => void handleSelectFixedEvent(e)}
            onCompleteSession={handleCompleteSession}
          />
        </>
      )}

      {/* FE-SC-01: Generate Schedule Modal (remounted per opening so its defaults are fresh, and per zone) */}
      {zone !== null && (
        <GenerateScheduleModal
          key={`${zone}:${generateKey}`}
          open={isGenerateOpen}
          onOpenChange={setIsGenerateOpen}
          isSubmitting={schedule.isBusy}
          errorMessage={schedule.generateError}
          needsRules={schedule.generateNeedsRules}
          timeZone={zone}
          focusFallback={() => pageSectionRef.current}
          onSubmit={handleGenerate}
        />
      )}

      {/* FE-SC-02: Edit / Remove Session Modal */}
      {zone !== null && (
        <EditSessionModal
          key={zone}
          session={shownSession}
          batchVersion={activeProposal?.version ?? null}
          conflicts={schedule.sessionConflicts}
          isBusy={schedule.isBusy}
          errorMessage={schedule.sessionError}
          timeZone={zone}
          isSelected={
            shownSession !== null && schedule.selectedSessionIds.includes(shownSession.sessionId)
          }
          onToggleSelected={(id) => controller.toggleDraftSessionSelection(id)}
          futureCommittedForTask={
            shownSession && schedule.calendar.status === 'ready'
              ? schedule.calendar.sessions.filter(
                  (c) =>
                    c.taskId === shownSession.taskId &&
                    c.status === 'CONFIRMED' &&
                    typeof c.version === 'number' &&
                    Date.parse(c.startAt) > now,
                )
              : []
          }
          replacementTargetId={
            shownSession
              ? (schedule.replacements.find((r) => r.proposedSessionId === shownSession.sessionId)
                  ?.replacesSessionId ?? null)
              : null
          }
          onSetReplacement={(pid, target) => controller.setReplacement(pid, target)}
          onManualPlaceInstead={(req) => controller.placeManualSession(req)}
          focusFallback={() => pageSectionRef.current}
          onClose={() => setSelectedSession(null)}
          onSave={handleEditSession}
          onDelete={handleDeleteSession}
        />
      )}

      {/* E1: Empty-slot Manual Scheduling Modal */}
      {zone !== null && (
        <ManualScheduleDialog
          open={manualSlot !== null}
          initialStartIso={manualSlot?.startIso ?? new Date(now).toISOString()}
          initialEndIso={manualSlot?.endIso ?? new Date(now + 3_600_000).toISOString()}
          timeZone={zone}
          isBusy={schedule.isBusy}
          focusFallback={() => pageSectionRef.current}
          onClose={() => setManualSlot(null)}
          onPlaceExistingTask={(req) => controller.placeManualSession(req)}
          onCreateTaskWithSession={(req) => controller.createManualTaskWithSession(req)}
          onSwitchToPersonalEvent={(startIso, endIso) => {
            setManualSlot(null)
            setPersonalEventModal({
              open: true,
              mode: 'create',
              event: null,
              occurrenceKey: null,
              initialStartIso: startIso,
              initialEndIso: endIso,
            })
          }}
        />
      )}

      {/* E1: Move/Resize/Complete Future Confirmed Session Modal */}
      {zone !== null && (
        <CommittedSessionDialog
          session={shownCommitted}
          timeZone={zone}
          isBusy={schedule.isBusy}
          focusFallback={() => pageSectionRef.current}
          onClose={() => setSelectedCommitted(null)}
          onMoveSession={(sessionId, req) => controller.moveConfirmedSession(sessionId, req)}
          onCompleteSession={handleCompleteSession}
        />
      )}

      {/* E1: Shared Personal Event Dialog (create from slot or edit occurrence) */}
      {zone !== null && (
        <PersonalEventDialog
          open={personalEventModal.open}
          mode={personalEventModal.mode}
          event={personalEventModal.event}
          initialStartIso={personalEventModal.initialStartIso}
          initialEndIso={personalEventModal.initialEndIso}
          occurrenceKey={personalEventModal.occurrenceKey}
          accountTimeZone={zone}
          focusFallback={() => pageSectionRef.current}
          onClose={() =>
            setPersonalEventModal({ open: false, mode: 'create', event: null, occurrenceKey: null })
          }
          onSaved={() => void controller.refresh()}
          onDeleted={() => void controller.refresh()}
        />
      )}

      <GroupDialog
        open={schedule.earlyCompletePrompt !== null}
        onOpenChange={(open) => {
          if (!open && !schedule.isBusy) controller.cancelEarlyComplete()
        }}
        title={t('schedulePage.xacNhanHoanThanhPhien')}
        description={schedule.earlyCompletePrompt?.title}
        focusFallback={() => pageSectionRef.current}
      >
        <div className="space-y-4">
          <p className="text-sm text-foreground">
            {t('schedulePage.banDaHoanThanhPhan')}
            {t('schedulePage.phong')}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={schedule.isBusy}
              onClick={() => controller.cancelEarlyComplete()}
            >
              {t('schedulePage.huy')}
            </Button>
            <Button
              type="button"
              className="h-11"
              disabled={schedule.isBusy}
              onClick={() => void controller.confirmEarlyComplete()}
            >
              {schedule.isBusy ? t('schedulePage.dangXuLy') : t('schedulePage.xacNhanHoanThanh')}
            </Button>
          </div>
        </div>
      </GroupDialog>
    </section>
  )
}
