import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { NativeSelect } from '@/components/ui/native-select'
import { formatInstant } from '@/lib/datetime'
import { useId, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  Eye,
  Link2,
  MapPin,
  Repeat,
  Save,
  Trash2,
} from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fieldDescribedBy, fieldErrorId } from '@/components/ui/field'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { fromZonedLocalInput, isValidTimeZone, toZonedLocalInput } from '@/lib/zoned-time'
import { cn } from '@/lib/utils'
import {
  createFixedEvent,
  deleteFixedEvent,
  previewFixedEvent,
  updateFixedEvent,
} from '../api/availabilityApi'
import { availabilityErrorMessageOf, availabilityFieldErrorsOf } from '../errors'
import {
  DAY_OF_WEEK_OPTIONS,
  RECURRENCE_LABELS,
  type EditScope,
  type EndMode,
  type FixedEventPreviewResponse,
  type FixedEventRequest,
  type FixedEventResponse,
  type MonthMode,
  type RecurrenceRule,
  type RecurrenceType,
  type RecurrenceUnit,
} from '../types'

interface PersonalEventDialogProps {
  open: boolean
  mode: 'create' | 'edit'
  event: FixedEventResponse | null
  initialStartIso?: string
  initialEndIso?: string
  occurrenceKey?: string | null
  accountTimeZone: string
  focusFallback?: () => HTMLElement | null
  onClose: () => void
  onSaved: (saved: FixedEventResponse) => void
  onDeleted?: (deletedId: number, scope: EditScope) => void
}

function defaultOnceBounds(
  timeZone: string,
  initialStartIso?: string,
  initialEndIso?: string,
): { startLocal: string; endLocal: string } {
  if (initialStartIso && initialEndIso) {
    return {
      startLocal: toZonedLocalInput(initialStartIso, timeZone),
      endLocal: toZonedLocalInput(initialEndIso, timeZone),
    }
  }
  const nextHourMs = Math.ceil((Date.now() + 60_000) / 3_600_000) * 3_600_000
  return {
    startLocal: toZonedLocalInput(new Date(nextHourMs).toISOString(), timeZone),
    endLocal: toZonedLocalInput(new Date(nextHourMs + 3_600_000).toISOString(), timeZone),
  }
}

function normalizeTimePayload(timeInput: string): string {
  const trimmed = timeInput.trim()
  return trimmed.length === 5 ? `${trimmed}:00` : trimmed
}

function timezoneOptions(current: string): string[] {
  let zones: string[]
  try {
    zones = Intl.supportedValuesOf('timeZone')
  } catch {
    zones = []
  }
  return zones.includes(current) || !current ? zones : [current, ...zones]
}

const NTH_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  {
    value: 1,
    get label() {
      return i18n.t('personalEventDialog.thuNhat')
    },
  },
  {
    value: 2,
    get label() {
      return i18n.t('personalEventDialog.thuHai')
    },
  },
  {
    value: 3,
    get label() {
      return i18n.t('personalEventDialog.thuBa')
    },
  },
  {
    value: 4,
    get label() {
      return i18n.t('personalEventDialog.thuTu')
    },
  },
  {
    value: 5,
    get label() {
      return i18n.t('personalEventDialog.thuNam')
    },
  },
  {
    value: -1,
    get label() {
      return i18n.t('personalEventDialog.cuoiCung')
    },
  },
]

export function PersonalEventDialog({
  open,
  mode,
  event,
  initialStartIso,
  initialEndIso,
  occurrenceKey,
  accountTimeZone,
  focusFallback,
  onClose,
  onSaved,
  onDeleted,
}: PersonalEventDialogProps) {
  const { t } = useTranslation()
  const dialogKey = `${mode}:${event?.id ?? 'new'}:${occurrenceKey ?? 'none'}:${initialStartIso ?? ''}:${initialEndIso ?? ''}`
  return (
    <GroupDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      title={
        mode === 'edit'
          ? t('personalEventDialog.chinhSuaSuKienCa')
          : t('personalEventDialog.taoSuKienCaNhan')
      }
      description={t('personalEventDialog.muiGioHienThiAccounttimezone', { accountTimeZone })}
      focusFallback={focusFallback}
    >
      {open && (
        <PersonalEventBody
          key={dialogKey}
          mode={mode}
          event={event}
          initialStartIso={initialStartIso}
          initialEndIso={initialEndIso}
          occurrenceKey={occurrenceKey ?? null}
          accountTimeZone={accountTimeZone}
          onClose={onClose}
          onSaved={onSaved}
          onDeleted={onDeleted}
        />
      )}
    </GroupDialog>
  )
}

function PersonalEventBody({
  mode,
  event,
  initialStartIso,
  initialEndIso,
  occurrenceKey: initialOccurrenceKey,
  accountTimeZone,
  onClose,
  onSaved,
  onDeleted,
}: {
  mode: 'create' | 'edit'
  event: FixedEventResponse | null
  initialStartIso?: string
  initialEndIso?: string
  occurrenceKey: string | null
  accountTimeZone: string
  onClose: () => void
  onSaved: (saved: FixedEventResponse) => void
  onDeleted?: (deletedId: number, scope: EditScope) => void
}) {
  const { t } = useTranslation()
  const isEdit = mode === 'edit' && event !== null
  const activeZone =
    event?.timeZone && isValidTimeZone(event.timeZone) ? event.timeZone : accountTimeZone
  const defaults = defaultOnceBounds(activeZone, initialStartIso, initialEndIso)

  const [title, setTitle] = useState(event?.title ?? '')
  const [note, setNote] = useState(event?.note ?? '')
  const [location, setLocation] = useState(event?.location ?? '')
  const [url, setUrl] = useState(event?.url ?? '')
  const [eventZone, setEventZone] = useState(activeZone)

  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>(
    event?.recurrenceType ?? 'ONCE',
  )

  // WEEKLY legacy fields
  const [dayOfWeek, setDayOfWeek] = useState<number>(event?.dayOfWeek ?? 1)
  const [startTime, setStartTime] = useState<string>(
    event?.startTime ? event.startTime.slice(0, 5) : '09:00',
  )
  const [endTime, setEndTime] = useState<string>(
    event?.endTime ? event.endTime.slice(0, 5) : '11:00',
  )
  const [effectiveFrom, setEffectiveFrom] = useState<string>(event?.effectiveFrom ?? '')
  const [effectiveUntil, setEffectiveUntil] = useState<string>(event?.effectiveUntil ?? '')

  // ONCE & CUSTOM occurrence bounds
  const [startAtLocal, setStartAtLocal] = useState<string>(() =>
    event?.startAt ? toZonedLocalInput(event.startAt, activeZone) : defaults.startLocal,
  )
  const [endAtLocal, setEndAtLocal] = useState<string>(() =>
    event?.endAt ? toZonedLocalInput(event.endAt, activeZone) : defaults.endLocal,
  )

  // CUSTOM recurrence rule fields
  const [unit, setUnit] = useState<RecurrenceUnit>(event?.rule?.unit ?? 'WEEK')
  const [interval, setInterval] = useState<string>(String(event?.rule?.interval ?? 1))
  const [weekdays, setWeekdays] = useState<number[]>(event?.rule?.weekdays ?? [1])
  const [monthMode, setMonthMode] = useState<MonthMode>(event?.rule?.monthMode ?? 'DAY_OF_MONTH')
  const [monthDay, setMonthDay] = useState<string>(String(event?.rule?.monthDay ?? 1))
  const [nth, setNth] = useState<number>(event?.rule?.nth ?? 1)
  const [nthWeekday, setNthWeekday] = useState<number>(event?.rule?.nthWeekday ?? 1)
  const [endMode, setEndMode] = useState<EndMode>(event?.rule?.endMode ?? 'NEVER')
  const [until, setUntil] = useState<string>(event?.rule?.until ?? '')
  const [count, setCount] = useState<string>(String(event?.rule?.count ?? 10))

  // Scoped edit/delete
  const [selectedOccurrenceKey, setSelectedOccurrenceKey] = useState<string | null>(
    initialOccurrenceKey,
  )
  const [scope, setScope] = useState<EditScope>(initialOccurrenceKey ? 'THIS_ONLY' : 'ALL')

  // Preview state
  const [preview, setPreview] = useState<FixedEventPreviewResponse | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const [formErrors, setFormErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const titleId = useId()
  const noteId = useId()
  const locationId = useId()
  const urlId = useId()
  // Label ↔ control ids (UI/UX audit A11Y-03): every field and choice group has an accessible name.
  const recurrenceLabelId = useId()
  const dayOfWeekId = useId()
  const startTimeId = useId()
  const endTimeId = useId()
  const effectiveFromId = useId()
  const effectiveUntilId = useId()
  const startAtId = useId()
  const endAtId = useId()
  const intervalId = useId()
  const unitId = useId()
  const weekdaysLabelId = useId()
  const monthModeLabelId = useId()
  const monthDayId = useId()
  const endModeLabelId = useId()
  const eventZoneId = useId()
  const scopeLabelId = useId()
  const untilId = useId()
  const countId = useId()

  function toggleWeekday(day: number) {
    setWeekdays((prev) =>
      prev.includes(day)
        ? prev.length > 1
          ? prev.filter((d) => d !== day)
          : prev
        : [...prev, day].sort((a, b) => a - b),
    )
  }

  function buildPayload(): { payload: FixedEventRequest | null; errors: Record<string, string> } {
    const errors: Record<string, string> = {}
    const trimmedTitle = title.trim()
    if (!trimmedTitle) errors.title = t('personalEventDialog.tieuDeSuKienKhong')
    else if (trimmedTitle.length > 255) errors.title = t('personalEventDialog.tieuDeToiDa255')

    const trimmedUrl = url.trim()
    if (trimmedUrl && !/^https?:\/\/\S+$/i.test(trimmedUrl)) {
      errors.url = t('personalEventDialog.urlPhaiBatDauBang')
    }

    if (recurrenceType === 'WEEKLY') {
      if (!startTime || !endTime) {
        errors.startTime = t('personalEventDialog.vuiLongNhapDayDu')
      } else if (startTime >= endTime) {
        errors.endTime = t('personalEventDialog.gioKetThucPhaiSau')
      }
      if (effectiveFrom && effectiveUntil && effectiveFrom > effectiveUntil) {
        errors.effectiveUntil = t('personalEventDialog.ngayKetThucPhaiTu')
      }
      if (Object.keys(errors).length > 0) return { payload: null, errors }

      return {
        errors: {},
        payload: {
          title: trimmedTitle,
          note: note.trim() || null,
          location: location.trim() || null,
          url: trimmedUrl || null,
          timeZone: eventZone,
          recurrenceType: 'WEEKLY',
          dayOfWeek,
          startTime: normalizeTimePayload(startTime),
          endTime: normalizeTimePayload(endTime),
          startAt: null,
          endAt: null,
          effectiveFrom: effectiveFrom.trim() || null,
          effectiveUntil: effectiveUntil.trim() || null,
          rule: null,
          ...(isEdit
            ? {
                scope,
                ...(scope !== 'ALL' && selectedOccurrenceKey
                  ? { occurrenceKey: selectedOccurrenceKey }
                  : {}),
              }
            : {}),
        },
      }
    }

    const startIso = fromZonedLocalInput(startAtLocal, eventZone)
    const endIso = fromZonedLocalInput(endAtLocal, eventZone)
    if (!startIso) errors.startAt = t('personalEventDialog.thoiGianBatDauKhong', { eventZone })
    if (!endIso) errors.endAt = t('personalEventDialog.thoiGianKetThucKhong', { eventZone })
    if (startIso && endIso && Date.parse(startIso) >= Date.parse(endIso)) {
      errors.endAt = t('personalEventDialog.thoiGianKetThucPhai')
    }

    if (recurrenceType === 'ONCE') {
      if (Object.keys(errors).length > 0 || !startIso || !endIso) return { payload: null, errors }
      return {
        errors: {},
        payload: {
          title: trimmedTitle,
          note: note.trim() || null,
          location: location.trim() || null,
          url: trimmedUrl || null,
          timeZone: eventZone,
          recurrenceType: 'ONCE',
          dayOfWeek: null,
          startTime: null,
          endTime: null,
          startAt: startIso,
          endAt: endIso,
          effectiveFrom: null,
          effectiveUntil: null,
          rule: null,
        },
      }
    }

    // CUSTOM
    const parsedInterval = Number(interval)
    if (!Number.isInteger(parsedInterval) || parsedInterval < 1 || parsedInterval > 366) {
      errors.interval = t('personalEventDialog.chuKyLapPhaiLa')
    }
    if (unit === 'WEEK' && weekdays.length === 0) {
      errors.weekdays = t('personalEventDialog.chonItNhatMotThu')
    }
    if (unit === 'MONTH' && monthMode === 'DAY_OF_MONTH') {
      const md = Number(monthDay)
      if (!Number.isInteger(md) || md < 1 || md > 31) {
        errors.monthDay = t('personalEventDialog.ngayTrongThangPhaiTu')
      }
    }
    if (endMode === 'UNTIL' && !until.trim()) {
      errors.until = t('personalEventDialog.vuiLongChonNgayKet')
    }
    if (endMode === 'COUNT') {
      const c = Number(count)
      if (!Number.isInteger(c) || c < 1 || c > 730) {
        errors.count = t('personalEventDialog.soLanLapPhaiTu')
      }
    }

    if (Object.keys(errors).length > 0 || !startIso || !endIso) {
      return { payload: null, errors }
    }

    const rule: RecurrenceRule = {
      unit,
      interval: parsedInterval,
      ...(unit === 'WEEK' ? { weekdays } : {}),
      ...(unit === 'MONTH'
        ? monthMode === 'DAY_OF_MONTH'
          ? { monthMode: 'DAY_OF_MONTH', monthDay: Number(monthDay) }
          : { monthMode: 'NTH_WEEKDAY', nth, nthWeekday }
        : {}),
      endMode,
      ...(endMode === 'UNTIL' ? { until: until.trim() } : {}),
      ...(endMode === 'COUNT' ? { count: Number(count) } : {}),
    }

    return {
      errors: {},
      payload: {
        title: trimmedTitle,
        note: note.trim() || null,
        location: location.trim() || null,
        url: trimmedUrl || null,
        timeZone: eventZone,
        recurrenceType: 'CUSTOM',
        dayOfWeek: null,
        startTime: null,
        endTime: null,
        startAt: startIso,
        endAt: endIso,
        effectiveFrom: null,
        effectiveUntil: null,
        rule,
        ...(isEdit
          ? {
              scope,
              ...(scope !== 'ALL' && selectedOccurrenceKey
                ? { occurrenceKey: selectedOccurrenceKey }
                : {}),
            }
          : {}),
      },
    }
  }

  async function handlePreview() {
    setPreviewError(null)
    const built = buildPayload()
    if (!built.payload) {
      setFormErrors(built.errors)
      return
    }
    setFormErrors({})
    setPreviewLoading(true)
    try {
      const res = await previewFixedEvent(built.payload, {
        fixedEventId: event?.id,
        limit: 10,
      })
      setPreview(res)
    } catch (err) {
      setPreviewError(availabilityErrorMessageOf(err))
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (isSubmitting) return
    setSubmitError(null)
    const built = buildPayload()
    if (!built.payload) {
      setFormErrors(built.errors)
      return
    }
    if (isEdit && scope !== 'ALL' && !selectedOccurrenceKey) {
      setSubmitError(t('personalEventDialog.hayChonMotLanCu'))
      return
    }

    setFormErrors({})
    setIsSubmitting(true)
    try {
      const saved = isEdit
        ? await updateFixedEvent(event.id, built.payload)
        : await createFixedEvent(built.payload)
      onSaved(saved)
      onClose()
    } catch (err) {
      setFormErrors(availabilityFieldErrorsOf(err))
      setSubmitError(availabilityErrorMessageOf(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleDelete() {
    if (!isEdit || isSubmitting) return
    if (scope !== 'ALL' && !selectedOccurrenceKey) {
      setSubmitError(t('personalEventDialog.hayChonMotLanCu2'))
      return
    }
    setIsSubmitting(true)
    setSubmitError(null)
    try {
      await deleteFixedEvent(event.id, {
        scope: event.recurrenceType === 'ONCE' ? undefined : scope,
        occurrenceKey:
          event.recurrenceType !== 'ONCE' && scope !== 'ALL' ? selectedOccurrenceKey : undefined,
      })
      onDeleted?.(event.id, scope)
      onClose()
    } catch (err) {
      setSubmitError(availabilityErrorMessageOf(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  const isRecurring = recurrenceType !== 'ONCE'

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <Label htmlFor={titleId} className="text-xs font-medium">
          {t('personalEventDialog.tieuDeSuKien')}
        </Label>
        <Input
          id={titleId}
          aria-invalid={formErrors.title ? true : undefined}
          aria-describedby={fieldDescribedBy(titleId, undefined, formErrors.title)}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('personalEventDialog.viDuHopNhomHoac')}
          disabled={isSubmitting}
          className="mt-1"
        />
        {formErrors.title && (
          <p id={fieldErrorId(titleId)} className="mt-1 text-xs text-destructive">
            {formErrors.title}
          </p>
        )}
      </div>

      {/* Recurrence type */}
      <div>
        <Label id={recurrenceLabelId} className="text-xs font-medium">
          {t('personalEventDialog.kieuLapLai')}
        </Label>
        <div
          role="group"
          aria-labelledby={recurrenceLabelId}
          className="mt-1 grid grid-cols-3 gap-2"
        >
          {(['ONCE', 'WEEKLY', 'CUSTOM'] as RecurrenceType[]).map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={recurrenceType === type}
              disabled={isSubmitting}
              onClick={() => setRecurrenceType(type)}
              className={cn(
                'flex min-h-9 items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors',
                recurrenceType === type
                  ? 'border-primary bg-accent text-accent-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              {type === 'ONCE' ? (
                <Calendar aria-hidden="true" className="h-3.5 w-3.5" />
              ) : (
                <Repeat aria-hidden="true" className="h-3.5 w-3.5" />
              )}
              {RECURRENCE_LABELS[type]}
            </button>
          ))}
        </div>
      </div>

      {/* Time fields */}
      {recurrenceType === 'WEEKLY' ? (
        <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
          <div>
            <Label htmlFor={dayOfWeekId} className="text-xs font-medium">
              {t('personalEventDialog.thuTrongTuan')}
            </Label>
            <NativeSelect
              id={dayOfWeekId}
              value={dayOfWeek}
              onChange={(e) => setDayOfWeek(Number(e.target.value))}
              disabled={isSubmitting}
              className="mt-1"
            >
              {DAY_OF_WEEK_OPTIONS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor={startTimeId} className="text-xs font-medium">
                {t('personalEventDialog.tuGio')}
              </Label>
              <Input
                id={startTimeId}
                aria-invalid={formErrors.startTime ? true : undefined}
                aria-describedby={fieldDescribedBy(startTimeId, undefined, formErrors.startTime)}
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.startTime && (
                <p id={fieldErrorId(startTimeId)} className="mt-1 text-xs text-destructive">
                  {formErrors.startTime}
                </p>
              )}
            </div>
            <div>
              <Label htmlFor={endTimeId} className="text-xs font-medium">
                {t('personalEventDialog.denGio')}
              </Label>
              <Input
                id={endTimeId}
                aria-invalid={formErrors.endTime ? true : undefined}
                aria-describedby={fieldDescribedBy(endTimeId, undefined, formErrors.endTime)}
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.endTime && (
                <p id={fieldErrorId(endTimeId)} className="mt-1 text-xs text-destructive">
                  {formErrors.endTime}
                </p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor={effectiveFromId} className="text-xs font-medium">
                {t('personalEventDialog.hieuLucTuNgayTuy')}
              </Label>
              <Input
                id={effectiveFromId}
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor={effectiveUntilId} className="text-xs font-medium">
                {t('personalEventDialog.denNgayTuyChon')}
              </Label>
              <Input
                id={effectiveUntilId}
                aria-invalid={formErrors.effectiveUntil ? true : undefined}
                aria-describedby={fieldDescribedBy(
                  effectiveUntilId,
                  undefined,
                  formErrors.effectiveUntil,
                )}
                type="date"
                value={effectiveUntil}
                onChange={(e) => setEffectiveUntil(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.effectiveUntil && (
                <p id={fieldErrorId(effectiveUntilId)} className="mt-1 text-xs text-destructive">
                  {formErrors.effectiveUntil}
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor={startAtId} className="text-xs font-medium">
                {recurrenceType === 'CUSTOM'
                  ? t('personalEventDialog.lanDauBatDau')
                  : t('personalEventDialog.batDau')}{' '}
                ({eventZone})
              </Label>
              <Input
                id={startAtId}
                aria-invalid={formErrors.startAt ? true : undefined}
                aria-describedby={fieldDescribedBy(startAtId, undefined, formErrors.startAt)}
                type="datetime-local"
                value={startAtLocal}
                onChange={(e) => setStartAtLocal(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.startAt && (
                <p id={fieldErrorId(startAtId)} className="mt-1 text-xs text-destructive">
                  {formErrors.startAt}
                </p>
              )}
            </div>
            <div>
              <Label htmlFor={endAtId} className="text-xs font-medium">
                {recurrenceType === 'CUSTOM'
                  ? t('personalEventDialog.lanDauKetThuc')
                  : t('personalEventDialog.ketThuc')}{' '}
                ({eventZone})
              </Label>
              <Input
                id={endAtId}
                aria-invalid={formErrors.endAt ? true : undefined}
                aria-describedby={fieldDescribedBy(endAtId, undefined, formErrors.endAt)}
                type="datetime-local"
                value={endAtLocal}
                onChange={(e) => setEndAtLocal(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.endAt && (
                <p id={fieldErrorId(endAtId)} className="mt-1 text-xs text-destructive">
                  {formErrors.endAt}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Custom recurrence dialog controls */}
      {recurrenceType === 'CUSTOM' && (
        <div className="space-y-3 rounded-lg border border-primary/30 bg-accent/30 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              {t('personalEventDialog.quyTacLapLaiTuy')}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {t('personalEventDialog.muiGioChuoiEventzone', { eventZone })}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor={intervalId} className="text-xs font-medium">
                {t('personalEventDialog.moi')}
              </Label>
              <Input
                id={intervalId}
                aria-invalid={formErrors.interval ? true : undefined}
                aria-describedby={fieldDescribedBy(intervalId, undefined, formErrors.interval)}
                type="number"
                min={1}
                max={366}
                value={interval}
                onChange={(e) => setInterval(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.interval && (
                <p id={fieldErrorId(intervalId)} className="mt-1 text-xs text-destructive">
                  {formErrors.interval}
                </p>
              )}
            </div>
            <div>
              <Label htmlFor={unitId} className="text-xs font-medium">
                {t('personalEventDialog.donVi')}
              </Label>
              <NativeSelect
                id={unitId}
                value={unit}
                onChange={(e) => setUnit(e.target.value as RecurrenceUnit)}
                disabled={isSubmitting}
                className="mt-1"
              >
                <option value="DAY">{t('personalEventDialog.ngay')}</option>
                <option value="WEEK">{t('personalEventDialog.tuan')}</option>
                <option value="MONTH">{t('personalEventDialog.thang')}</option>
              </NativeSelect>
            </div>
          </div>

          {unit === 'WEEK' && (
            <div>
              <Label id={weekdaysLabelId} className="text-xs font-medium">
                {t('personalEventDialog.lapVaoCacThu')}
              </Label>
              <div
                role="group"
                aria-labelledby={weekdaysLabelId}
                aria-describedby={fieldDescribedBy(weekdaysLabelId, undefined, formErrors.weekdays)}
                className="mt-1 flex flex-wrap gap-1.5"
              >
                {DAY_OF_WEEK_OPTIONS.map((d) => {
                  const selected = weekdays.includes(d.value)
                  return (
                    <button
                      key={d.value}
                      type="button"
                      aria-pressed={selected}
                      aria-label={d.label}
                      onClick={() => toggleWeekday(d.value)}
                      className={cn(
                        'min-h-8 min-w-9 rounded-md border px-2 text-xs font-medium transition-colors',
                        selected
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {d.shortLabel}
                    </button>
                  )
                })}
              </div>
              {formErrors.weekdays && (
                <p id={fieldErrorId(weekdaysLabelId)} className="mt-1 text-xs text-destructive">
                  {formErrors.weekdays}
                </p>
              )}
            </div>
          )}

          {unit === 'MONTH' && (
            <div className="space-y-2">
              <Label id={monthModeLabelId} className="text-xs font-medium">
                {t('personalEventDialog.kieuLapTheoThang')}
              </Label>
              <div
                role="group"
                aria-labelledby={monthModeLabelId}
                className="grid grid-cols-2 gap-2"
              >
                <button
                  type="button"
                  aria-pressed={monthMode === 'DAY_OF_MONTH'}
                  onClick={() => setMonthMode('DAY_OF_MONTH')}
                  className={cn(
                    'min-h-9 rounded-md border px-2 text-xs font-medium',
                    monthMode === 'DAY_OF_MONTH'
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-background text-muted-foreground',
                  )}
                >
                  {t('personalEventDialog.theoNgayTrongThang')}
                </button>
                <button
                  type="button"
                  aria-pressed={monthMode === 'NTH_WEEKDAY'}
                  onClick={() => setMonthMode('NTH_WEEKDAY')}
                  className={cn(
                    'min-h-9 rounded-md border px-2 text-xs font-medium',
                    monthMode === 'NTH_WEEKDAY'
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-background text-muted-foreground',
                  )}
                >
                  {t('personalEventDialog.theoThuTrongTuan')}
                </button>
              </div>
              {monthMode === 'DAY_OF_MONTH' ? (
                <div>
                  <Label htmlFor={monthDayId} className="text-xs font-medium">
                    {t('personalEventDialog.ngay131')}
                  </Label>
                  <Input
                    id={monthDayId}
                    aria-invalid={formErrors.monthDay ? true : undefined}
                    aria-describedby={fieldDescribedBy(monthDayId, undefined, formErrors.monthDay)}
                    type="number"
                    min={1}
                    max={31}
                    value={monthDay}
                    onChange={(e) => setMonthDay(e.target.value)}
                    className="mt-1"
                  />
                  {formErrors.monthDay && (
                    <p id={fieldErrorId(monthDayId)} className="mt-1 text-xs text-destructive">
                      {formErrors.monthDay}
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <NativeSelect
                    aria-label={t('personalEventDialog.tuanThuMayTrongThang')}
                    value={nth}
                    onChange={(e) => setNth(Number(e.target.value))}
                    size="sm"
                  >
                    {NTH_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect
                    aria-label={t('personalEventDialog.thuTrongTuan')}
                    value={nthWeekday}
                    onChange={(e) => setNthWeekday(Number(e.target.value))}
                    size="sm"
                  >
                    {DAY_OF_WEEK_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              )}
            </div>
          )}

          {/* End mode */}
          <div className="space-y-2">
            <Label id={endModeLabelId} className="text-xs font-medium">
              {t('personalEventDialog.ketThucChuoi')}
            </Label>
            <div role="group" aria-labelledby={endModeLabelId} className="grid grid-cols-3 gap-2">
              {(
                [
                  ['NEVER', t('personalEventDialog.khongKetThuc')],
                  ['UNTIL', t('personalEventDialog.denNgay')],
                  ['COUNT', t('personalEventDialog.sauNLan')],
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  aria-pressed={endMode === modeKey}
                  onClick={() => setEndMode(modeKey)}
                  className={cn(
                    'min-h-8 rounded-md border px-2 text-xs font-medium',
                    endMode === modeKey
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-background text-muted-foreground',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {endMode === 'UNTIL' && (
              <div>
                <Input
                  id={untilId}
                  aria-invalid={formErrors.until ? true : undefined}
                  aria-describedby={fieldDescribedBy(untilId, undefined, formErrors.until)}
                  aria-label={t('personalEventDialog.denNgay')}
                  type="date"
                  value={until}
                  onChange={(e) => setUntil(e.target.value)}
                  className="mt-1"
                />
                {formErrors.until && (
                  <p id={fieldErrorId(untilId)} className="mt-1 text-xs text-destructive">
                    {formErrors.until}
                  </p>
                )}
              </div>
            )}
            {endMode === 'COUNT' && (
              <div>
                <Input
                  id={countId}
                  aria-invalid={formErrors.count ? true : undefined}
                  aria-describedby={fieldDescribedBy(countId, undefined, formErrors.count)}
                  aria-label={t('personalEventDialog.sauNLan')}
                  type="number"
                  min={1}
                  max={730}
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                  className="mt-1"
                />
                {formErrors.count && (
                  <p id={fieldErrorId(countId)} className="mt-1 text-xs text-destructive">
                    {formErrors.count}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Preview button for recurring events */}
      {isRecurring && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={previewLoading || isSubmitting}
              onClick={() => void handlePreview()}
            >
              <Eye aria-hidden="true" className="h-3.5 w-3.5" />
              {previewLoading
                ? t('personalEventDialog.dangXemTruoc')
                : t('personalEventDialog.xemTruocCacLanLap')}
            </Button>
            {selectedOccurrenceKey && (
              <Badge variant="proposed">
                {t('personalEventDialog.dangChonLanSelectedoccurrencekey', {
                  selectedOccurrenceKey,
                })}
              </Badge>
            )}
          </div>

          {previewError && <p className="text-xs text-destructive">{previewError}</p>}

          {preview && (
            <div className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">
                  {t('personalEventDialog.xemTruocPreviewoccurrencesLanDau', {
                    previewOccurrences: preview.occurrences.length,
                  })}
                </span>
                {preview.truncated && (
                  <span className="text-muted-foreground">
                    {t('personalEventDialog.conCacLanTiepTheo')}
                  </span>
                )}
              </div>
              {preview.droppedExceptions > 0 && (
                <div className="flex items-start gap-1.5 rounded-md border border-warning-border bg-warning-soft p-2 text-warning-soft-foreground">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    {t('personalEventDialog.canhBaoSuaQuyTac', {
                      previewDroppedExceptions: preview.droppedExceptions,
                    })}
                  </span>
                </div>
              )}
              {preview.occurrences.length === 0 ? (
                <p className="text-muted-foreground">{t('personalEventDialog.khongCoLanLapNao')}</p>
              ) : (
                <ul className="max-h-36 space-y-1 overflow-y-auto">
                  {preview.occurrences.map((occ) => {
                    const isPicked = selectedOccurrenceKey === occ.occurrenceKey
                    return (
                      <li
                        key={occ.occurrenceKey}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 px-2 py-1"
                      >
                        <span>
                          {formatInstant(occ.startAt, eventZone)} →{' '}
                          {formatInstant(occ.endAt, eventZone)}
                        </span>
                        {isEdit && (
                          <button
                            type="button"
                            aria-pressed={isPicked}
                            onClick={() => {
                              setSelectedOccurrenceKey(occ.occurrenceKey)
                              if (scope === 'ALL') setScope('THIS_ONLY')
                            }}
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[11px] font-medium',
                              isPicked
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-muted text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {isPicked
                              ? t('personalEventDialog.daChon')
                              : t('personalEventDialog.chonLanNay')}
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Metadata: location, url, timeZone, note */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={locationId} className="flex items-center gap-1 text-xs font-medium">
            <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
            {t('personalEventDialog.diaDiemTuyChon')}
          </Label>
          <Input
            id={locationId}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder={t('personalEventDialog.phongDiaChi')}
            disabled={isSubmitting}
            className="mt-1"
          />
        </div>
        <div>
          <Label htmlFor={urlId} className="flex items-center gap-1 text-xs font-medium">
            <Link2 aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
            {t('personalEventDialog.linkDinhKemTuyChon')}
          </Label>
          <Input
            id={urlId}
            aria-invalid={formErrors.url ? true : undefined}
            aria-describedby={fieldDescribedBy(urlId, undefined, formErrors.url)}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            disabled={isSubmitting}
            className="mt-1"
          />
          {formErrors.url && (
            <p id={fieldErrorId(urlId)} className="mt-1 text-xs text-destructive">
              {formErrors.url}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={noteId} className="text-xs font-medium">
            {t('personalEventDialog.moTaTuyChon')}
          </Label>
          <Input
            id={noteId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('personalEventDialog.ghiChuThemChoSu')}
            disabled={isSubmitting}
            className="mt-1"
          />
        </div>
        <div>
          <Label htmlFor={eventZoneId} className="text-xs font-medium">
            {t('personalEventDialog.muiGioSuKien')}
          </Label>
          <NativeSelect
            id={eventZoneId}
            value={eventZone}
            onChange={(e) => setEventZone(e.target.value)}
            disabled={isSubmitting}
            className="mt-1"
          >
            {timezoneOptions(eventZone).map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {/* Scope selector for recurring edits/deletes */}
      {isEdit && event.recurrenceType !== 'ONCE' && (
        <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
          <Label id={scopeLabelId} className="text-xs font-medium">
            {t('personalEventDialog.phamViApDungKhi')}
          </Label>
          <div
            role="group"
            aria-labelledby={scopeLabelId}
            className="grid grid-cols-1 gap-1.5 sm:grid-cols-3"
          >
            {(
              [
                ['THIS_ONLY', t('personalEventDialog.chiLanNay')],
                ['THIS_AND_FOLLOWING', t('personalEventDialog.lanNayVaCacLan')],
                ['ALL', t('personalEventDialog.toanBoChuoi')],
              ] as const
            ).map(([scopeVal, label]) => {
              const disabled = scopeVal !== 'ALL' && !selectedOccurrenceKey
              return (
                <button
                  key={scopeVal}
                  type="button"
                  aria-pressed={scope === scopeVal}
                  disabled={disabled || isSubmitting}
                  onClick={() => setScope(scopeVal)}
                  className={cn(
                    'min-h-9 rounded-md border px-2 text-xs font-medium transition-colors',
                    scope === scopeVal
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-background text-muted-foreground',
                    disabled && 'cursor-not-allowed opacity-50',
                  )}
                >
                  {label}
                </button>
              )
            })}
          </div>
          {!selectedOccurrenceKey && (
            <p className="text-[11px] text-muted-foreground">
              {t('personalEventDialog.bamQuotXemTruocCac')}
            </p>
          )}
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-xs text-destructive-soft-foreground"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{submitError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div>
          {isEdit &&
            (!confirmDelete ? (
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting}
                onClick={() => setConfirmDelete(true)}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 aria-hidden="true" className="h-4 w-4" />
                {t('personalEventDialog.xoaSuKien')}
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={() => void handleDelete()}
                >
                  {t('personalEventDialog.xacNhanXoa')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={() => setConfirmDelete(false)}
                >
                  {t('personalEventDialog.huyXoa')}
                </Button>
              </div>
            ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
            {t('personalEventDialog.huy')}
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            <Save aria-hidden="true" className="h-4 w-4" />
            {isSubmitting ? t('personalEventDialog.dangLuu') : t('personalEventDialog.luuSuKien')}
          </Button>
        </div>
      </div>
    </form>
  )
}
