import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { formatInstant } from '@/lib/datetime'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  History,
  Link2,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Users,
} from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'
import { GroupEventsInboxPage } from '@/features/groups/components/GroupEventsInboxPage'
import { getToken, subscribeToken } from '@/lib/auth-token'
import { isValidTimeZone } from '@/lib/zoned-time'
import { cn } from '@/lib/utils'
import { listFixedEvents } from '../api/availabilityApi'
import { availabilityErrorMessageOf } from '../errors'
import {
  RECURRENCE_LABELS,
  getDayOfWeekLabel,
  getDayOfWeekShortLabel,
  type FixedEventResponse,
} from '../types'
import { PersonalEventDialog } from './PersonalEventDialog'

const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh'

type EventsTab = 'personal' | 'group'

function describeRuleSummary(event: FixedEventResponse): string {
  if (event.recurrenceType === 'ONCE') return ''
  if (event.recurrenceType === 'WEEKLY') {
    const dayLabel = event.dayOfWeek
      ? getDayOfWeekLabel(event.dayOfWeek)
      : i18n.t('eventsPage.hangTuan')
    const range =
      event.startTime && event.endTime
        ? `${event.startTime.slice(0, 5)}–${event.endTime.slice(0, 5)}`
        : ''
    return `${dayLabel} · ${range}`
  }
  const rule = event.rule
  if (!rule) return i18n.t('eventsPage.lapTuyChinh')
  const unitLabel =
    rule.unit === 'DAY'
      ? i18n.t('eventsPage.ngay')
      : rule.unit === 'WEEK'
        ? i18n.t('eventsPage.tuan')
        : i18n.t('eventsPage.thang')
  const parts = [
    i18n.t('eventsPage.moiRuleintervalUnitlabel', { ruleInterval: rule.interval, unitLabel }),
  ]
  if (rule.unit === 'WEEK' && rule.weekdays && rule.weekdays.length > 0) {
    parts.push(rule.weekdays.map(getDayOfWeekShortLabel).join(', '))
  }
  if (rule.unit === 'MONTH') {
    if (rule.monthMode === 'NTH_WEEKDAY' && rule.nth && rule.nthWeekday) {
      const nthText =
        rule.nth === -1
          ? i18n.t('eventsPage.cuoi')
          : i18n.t('eventsPage.thuRulenth', { ruleNth: rule.nth })
      parts.push(`${getDayOfWeekLabel(rule.nthWeekday)} ${nthText}`)
    } else if (rule.monthDay) {
      parts.push(i18n.t('eventsPage.ngayRulemonthday', { ruleMonthDay: rule.monthDay }))
    }
  }
  if (rule.endMode === 'UNTIL' && rule.until)
    parts.push(i18n.t('eventsPage.denRuleuntil', { ruleUntil: rule.until }))
  else if (rule.endMode === 'COUNT' && rule.count)
    parts.push(i18n.t('eventsPage.rulecountLan', { ruleCount: rule.count }))
  return parts.join(' · ')
}

function formatEventWarning(code: string): string {
  if (code === 'SESSION_AFFECTED') {
    return i18n.t('eventsPage.motSoPhienLichDa')
  }
  if (code === 'EVENT_OVERLAP') {
    return i18n.t('eventsPage.suKienNayTrungGio')
  }
  return code
}

export function EventsPage() {
  const { t } = useTranslation()
  const currentUserState = useCurrentUser()
  const rawTimeZone =
    currentUserState.status === 'ready' ? (currentUserState.user.timezone ?? '') : ''
  const accountTimeZone = isValidTimeZone(rawTimeZone) ? rawTimeZone : DEFAULT_TIME_ZONE

  const [tab, setTab] = useState<EventsTab>('personal')
  const [events, setEvents] = useState<FixedEventResponse[]>([])
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveNotice, setSaveNotice] = useState<{
    event: FixedEventResponse
    pastSeriesId: number | null
  } | null>(null)
  const [knownPastSeriesIds, setKnownPastSeriesIds] = useState<number[]>([])

  const [dialogState, setDialogState] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    event: FixedEventResponse | null
  }>({ open: false, mode: 'create', event: null })

  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const contextEpochRef = useRef<number>(0)
  const boundTokenRef = useRef<string | null>(getToken())

  const fetchEvents = useCallback(async () => {
    const startToken = getToken()
    const startEpoch = contextEpochRef.current
    setIsLoading(true)
    setLoadError(null)
    try {
      const data = await listFixedEvents()
      if (contextEpochRef.current !== startEpoch || getToken() !== startToken) return
      setEvents(data)
    } catch (error) {
      if (contextEpochRef.current !== startEpoch || getToken() !== startToken) return
      setLoadError(availabilityErrorMessageOf(error))
    } finally {
      if (contextEpochRef.current === startEpoch && getToken() === startToken) {
        setIsLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => {
      void fetchEvents()
    })
  }, [fetchEvents])

  useEffect(() => {
    return subscribeToken(() => {
      const current = getToken()
      if (current === boundTokenRef.current) return
      boundTokenRef.current = current
      contextEpochRef.current += 1
      setDialogState({ open: false, mode: 'create', event: null })
      setSaveNotice(null)
      setKnownPastSeriesIds([])
      setEvents([])
      void fetchEvents()
    })
  }, [fetchEvents])

  function handleSaved(saved: FixedEventResponse) {
    const pastId = saved.pastSeriesId ?? null
    if (pastId !== null) {
      setKnownPastSeriesIds((prev) => (prev.includes(pastId) ? prev : [...prev, pastId]))
    }
    setSaveNotice({ event: saved, pastSeriesId: pastId })
    void fetchEvents()
  }

  function handleDeleted() {
    setSaveNotice(null)
    void fetchEvents()
  }

  const pastIdSet = new Set(knownPastSeriesIds)

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-6xl space-y-6">
      <PageHeader
        eyebrow={t('eventsPage.khongGianCaNhan')}
        title={t('eventsPage.suKien')}
        description={t('eventsPage.quanLySuKienCa')}
        actions={
          tab === 'personal' ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-11"
                disabled={isLoading}
                onClick={() => void fetchEvents()}
              >
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
                {t('eventsPage.taiLai')}
              </Button>
              <Button
                type="button"
                className="h-11"
                onClick={() => setDialogState({ open: true, mode: 'create', event: null })}
              >
                <Plus aria-hidden="true" className="h-4 w-4" />
                {t('eventsPage.taoSuKien')}
              </Button>
            </div>
          ) : undefined
        }
      />

      {/* Tabs: Personal Events vs My Group Events */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-3" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'personal'}
          onClick={() => setTab('personal')}
          className={cn(
            'inline-flex min-h-10 items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors',
            tab === 'personal'
              ? 'border-primary bg-accent text-accent-foreground'
              : 'border-border bg-card text-muted-foreground hover:text-foreground',
          )}
        >
          <Calendar aria-hidden="true" className="h-4 w-4" />
          {t('eventsPage.suKienCaNhan')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'group'}
          onClick={() => setTab('group')}
          className={cn(
            'inline-flex min-h-10 items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors',
            tab === 'group'
              ? 'border-primary bg-accent text-accent-foreground'
              : 'border-border bg-card text-muted-foreground hover:text-foreground',
          )}
        >
          <Users aria-hidden="true" className="h-4 w-4" />
          {t('eventsPage.suKienNhomCuaToi')}
        </button>
      </div>

      {tab === 'group' ? (
        <GroupEventsInboxPage embedded />
      ) : (
        <div className="space-y-4">
          <h2 ref={headingRef} className="sr-only">
            {t('eventsPage.danhSachSuKienCa')}
          </h2>

          {saveNotice && (
            <div
              role="status"
              className="space-y-2 rounded-xl border border-warning-border bg-warning-soft p-4 text-sm text-warning-soft-foreground"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {t('eventsPage.daLuuSuKienQuot', { eventTitle: saveNotice.event.title })}
                </span>
                <button
                  type="button"
                  onClick={() => setSaveNotice(null)}
                  className="text-xs font-medium underline hover:text-foreground"
                >
                  {t('eventsPage.dong')}
                </button>
              </div>

              {saveNotice.event.warnings.length > 0 && (
                <ul className="space-y-1 text-xs">
                  {saveNotice.event.warnings.map((w, idx) => (
                    <li key={`${w}-${idx}`} className="flex items-start gap-1.5">
                      <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{formatEventWarning(w)}</span>
                    </li>
                  ))}
                </ul>
              )}

              {saveNotice.event.overlapCheck && (
                <p className="text-xs">
                  {t('eventsPage.phamViKiemTraTrung')}{' '}
                  {formatInstant(saveNotice.event.overlapCheck.checkedFrom, accountTimeZone)} →{' '}
                  {formatInstant(saveNotice.event.overlapCheck.checkedUntil, accountTimeZone)} (
                  {t('eventsPage.overlapcheckoverlappingoccurrencesLanTrung', {
                    overlapCheckOverlappingOccurrences:
                      saveNotice.event.overlapCheck.overlappingOccurrences,
                  })}
                </p>
              )}

              {(saveNotice.event.droppedExceptions ?? 0) > 0 && (
                <p className="text-xs">
                  {t('eventsPage.daBoEventdroppedexceptionsNgoaiLe', {
                    eventDroppedExceptions: saveNotice.event.droppedExceptions,
                  })}
                </p>
              )}

              {saveNotice.pastSeriesId !== null && (
                <p className="flex items-center gap-1.5 text-xs font-medium">
                  <History aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                  {t('eventsPage.cacLanDaDienRa', {
                    saveNoticePastSeriesId: saveNotice.pastSeriesId,
                  })}
                </p>
              )}
            </div>
          )}

          {loadError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
            >
              <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span>{loadError}</span>
            </div>
          )}

          {isLoading ? (
            <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
              {t('eventsPage.dangTaiDanhSachSu')}
            </p>
          ) : events.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
              <p className="text-sm font-medium text-foreground">
                {t('eventsPage.banChuaCoSuKien')}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('eventsPage.themLichHocCoDinh')}
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {events.map((event) => {
                const isHistorical = pastIdSet.has(event.id)
                const zone = event.timeZone ?? accountTimeZone
                return (
                  <li
                    key={event.id}
                    className={cn(
                      'rounded-xl border bg-card p-4 shadow-xs',
                      isHistorical ? 'border-border/70 opacity-85' : 'border-border',
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-semibold text-foreground">
                            {event.title}
                          </span>
                          <Badge variant={event.recurrenceType === 'ONCE' ? 'neutral' : 'proposed'}>
                            <Repeat aria-hidden="true" className="mr-1 h-3 w-3" />
                            {RECURRENCE_LABELS[event.recurrenceType]}
                          </Badge>
                          {isHistorical && (
                            <Badge variant="neutral">
                              <History aria-hidden="true" className="mr-1 h-3 w-3" />
                              {t('eventsPage.doanLichSuEventid', { eventId: event.id })}
                            </Badge>
                          )}
                        </div>

                        {event.recurrenceType === 'ONCE' ? (
                          <p className="text-sm text-muted-foreground">
                            {formatInstant(event.startAt, zone)} →{' '}
                            {formatInstant(event.endAt, zone)} ({zone})
                          </p>
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            {describeRuleSummary(event)}
                            {event.startAt && event.endAt
                              ? t('eventsPage.batDauStartatzone', {
                                  startAtZone: formatInstant(event.startAt, zone),
                                })
                              : ''}
                            {` (${zone})`}
                          </p>
                        )}

                        <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                          {event.location && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin aria-hidden="true" className="h-3.5 w-3.5" />
                              {event.location}
                            </span>
                          )}
                          {event.url && (
                            <a
                              href={event.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-primary hover:underline"
                            >
                              <Link2 aria-hidden="true" className="h-3.5 w-3.5" />
                              {event.url}
                            </a>
                          )}
                        </div>

                        {event.note && (
                          <p className="text-xs text-muted-foreground">{event.note}</p>
                        )}
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setDialogState({ open: true, mode: 'edit', event })}
                      >
                        <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
                        {t('eventsPage.suaXoa')}
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      <PersonalEventDialog
        open={dialogState.open}
        mode={dialogState.mode}
        event={dialogState.event}
        accountTimeZone={accountTimeZone}
        focusFallback={() => headingRef.current}
        onClose={() => setDialogState({ open: false, mode: 'create', event: null })}
        onSaved={handleSaved}
        onDeleted={handleDeleted}
      />
    </section>
  )
}
