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

function formatInstantDisplay(iso: string, timeZone: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('vi-VN', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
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
  { value: 1, label: 'Thứ nhất' },
  { value: 2, label: 'Thứ hai' },
  { value: 3, label: 'Thứ ba' },
  { value: 4, label: 'Thứ tư' },
  { value: 5, label: 'Thứ năm' },
  { value: -1, label: 'Cuối cùng' },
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
  const dialogKey = `${mode}:${event?.id ?? 'new'}:${occurrenceKey ?? 'none'}:${initialStartIso ?? ''}:${initialEndIso ?? ''}`
  return (
    <GroupDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      title={mode === 'edit' ? 'Chỉnh sửa sự kiện cá nhân' : 'Tạo sự kiện cá nhân'}
      description={`Múi giờ hiển thị: ${accountTimeZone}.`}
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
    if (!trimmedTitle) errors.title = 'Tiêu đề sự kiện không được để trống.'
    else if (trimmedTitle.length > 255) errors.title = 'Tiêu đề tối đa 255 ký tự.'

    const trimmedUrl = url.trim()
    if (trimmedUrl && !/^https?:\/\/\S+$/i.test(trimmedUrl)) {
      errors.url = 'URL phải bắt đầu bằng http:// hoặc https://.'
    }

    if (recurrenceType === 'WEEKLY') {
      if (!startTime || !endTime) {
        errors.startTime = 'Vui lòng nhập đầy đủ giờ bắt đầu và kết thúc.'
      } else if (startTime >= endTime) {
        errors.endTime = 'Giờ kết thúc phải sau giờ bắt đầu.'
      }
      if (effectiveFrom && effectiveUntil && effectiveFrom > effectiveUntil) {
        errors.effectiveUntil = 'Ngày kết thúc phải từ ngày bắt đầu trở đi.'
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
    if (!startIso) errors.startAt = `Thời gian bắt đầu không hợp lệ ở múi giờ ${eventZone}.`
    if (!endIso) errors.endAt = `Thời gian kết thúc không hợp lệ ở múi giờ ${eventZone}.`
    if (startIso && endIso && Date.parse(startIso) >= Date.parse(endIso)) {
      errors.endAt = 'Thời gian kết thúc phải sau thời gian bắt đầu.'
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
      errors.interval = 'Chu kỳ lặp phải là số nguyên từ 1 đến 366.'
    }
    if (unit === 'WEEK' && weekdays.length === 0) {
      errors.weekdays = 'Chọn ít nhất một thứ trong tuần.'
    }
    if (unit === 'MONTH' && monthMode === 'DAY_OF_MONTH') {
      const md = Number(monthDay)
      if (!Number.isInteger(md) || md < 1 || md > 31) {
        errors.monthDay = 'Ngày trong tháng phải từ 1 đến 31.'
      }
    }
    if (endMode === 'UNTIL' && !until.trim()) {
      errors.until = 'Vui lòng chọn ngày kết thúc chuỗi.'
    }
    if (endMode === 'COUNT') {
      const c = Number(count)
      if (!Number.isInteger(c) || c < 1 || c > 730) {
        errors.count = 'Số lần lặp phải từ 1 đến 730.'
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
      setSubmitError('Hãy chọn một lần cụ thể từ lịch hoặc bản xem trước để sửa theo phạm vi này.')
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
      setSubmitError('Hãy chọn một lần cụ thể để xóa theo phạm vi này.')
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
          Tiêu đề sự kiện *
        </Label>
        <Input
          id={titleId}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Ví dụ: Họp nhóm hoặc Lịch học cố định"
          disabled={isSubmitting}
          className="mt-1"
        />
        {formErrors.title && <p className="mt-1 text-xs text-destructive">{formErrors.title}</p>}
      </div>

      {/* Recurrence type */}
      <div>
        <Label className="text-xs font-medium">Kiểu lặp lại</Label>
        <div className="mt-1 grid grid-cols-3 gap-2">
          {(['ONCE', 'WEEKLY', 'CUSTOM'] as RecurrenceType[]).map((type) => (
            <button
              key={type}
              type="button"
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
            <Label className="text-xs font-medium">Thứ trong tuần</Label>
            <select
              value={dayOfWeek}
              onChange={(e) => setDayOfWeek(Number(e.target.value))}
              disabled={isSubmitting}
              className="mt-1 flex h-9 w-full rounded-md border border-muted-foreground/70 bg-background px-3 text-sm text-foreground"
            >
              {DAY_OF_WEEK_OPTIONS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs font-medium">Từ giờ</Label>
              <Input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.startTime && (
                <p className="mt-1 text-xs text-destructive">{formErrors.startTime}</p>
              )}
            </div>
            <div>
              <Label className="text-xs font-medium">Đến giờ</Label>
              <Input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.endTime && (
                <p className="mt-1 text-xs text-destructive">{formErrors.endTime}</p>
              )}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs font-medium">Hiệu lực từ ngày (tùy chọn)</Label>
              <Input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs font-medium">Đến ngày (tùy chọn)</Label>
              <Input
                type="date"
                value={effectiveUntil}
                onChange={(e) => setEffectiveUntil(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.effectiveUntil && (
                <p className="mt-1 text-xs text-destructive">{formErrors.effectiveUntil}</p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs font-medium">
                {recurrenceType === 'CUSTOM' ? 'Lần đầu bắt đầu' : 'Bắt đầu'} ({eventZone})
              </Label>
              <Input
                type="datetime-local"
                value={startAtLocal}
                onChange={(e) => setStartAtLocal(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.startAt && (
                <p className="mt-1 text-xs text-destructive">{formErrors.startAt}</p>
              )}
            </div>
            <div>
              <Label className="text-xs font-medium">
                {recurrenceType === 'CUSTOM' ? 'Lần đầu kết thúc' : 'Kết thúc'} ({eventZone})
              </Label>
              <Input
                type="datetime-local"
                value={endAtLocal}
                onChange={(e) => setEndAtLocal(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.endAt && (
                <p className="mt-1 text-xs text-destructive">{formErrors.endAt}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Custom recurrence dialog controls */}
      {recurrenceType === 'CUSTOM' && (
        <div className="space-y-3 rounded-lg border border-primary/30 bg-accent/30 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">Quy tắc lặp lại tùy chỉnh</span>
            <span className="text-[11px] text-muted-foreground">Múi giờ chuỗi: {eventZone}</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs font-medium">Mỗi</Label>
              <Input
                type="number"
                min={1}
                max={366}
                value={interval}
                onChange={(e) => setInterval(e.target.value)}
                disabled={isSubmitting}
                className="mt-1"
              />
              {formErrors.interval && (
                <p className="mt-1 text-xs text-destructive">{formErrors.interval}</p>
              )}
            </div>
            <div>
              <Label className="text-xs font-medium">Đơn vị</Label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value as RecurrenceUnit)}
                disabled={isSubmitting}
                className="mt-1 flex h-10 w-full rounded-md border border-muted-foreground/70 bg-background px-3 text-sm text-foreground"
              >
                <option value="DAY">Ngày</option>
                <option value="WEEK">Tuần</option>
                <option value="MONTH">Tháng</option>
              </select>
            </div>
          </div>

          {unit === 'WEEK' && (
            <div>
              <Label className="text-xs font-medium">Lặp vào các thứ</Label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {DAY_OF_WEEK_OPTIONS.map((d) => {
                  const selected = weekdays.includes(d.value)
                  return (
                    <button
                      key={d.value}
                      type="button"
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
                <p className="mt-1 text-xs text-destructive">{formErrors.weekdays}</p>
              )}
            </div>
          )}

          {unit === 'MONTH' && (
            <div className="space-y-2">
              <Label className="text-xs font-medium">Kiểu lặp theo tháng</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMonthMode('DAY_OF_MONTH')}
                  className={cn(
                    'min-h-9 rounded-md border px-2 text-xs font-medium',
                    monthMode === 'DAY_OF_MONTH'
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-background text-muted-foreground',
                  )}
                >
                  Theo ngày trong tháng
                </button>
                <button
                  type="button"
                  onClick={() => setMonthMode('NTH_WEEKDAY')}
                  className={cn(
                    'min-h-9 rounded-md border px-2 text-xs font-medium',
                    monthMode === 'NTH_WEEKDAY'
                      ? 'border-primary bg-accent text-accent-foreground'
                      : 'border-border bg-background text-muted-foreground',
                  )}
                >
                  Theo thứ trong tuần
                </button>
              </div>
              {monthMode === 'DAY_OF_MONTH' ? (
                <div>
                  <Label className="text-xs font-medium">Ngày (1–31)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={31}
                    value={monthDay}
                    onChange={(e) => setMonthDay(e.target.value)}
                    className="mt-1"
                  />
                  {formErrors.monthDay && (
                    <p className="mt-1 text-xs text-destructive">{formErrors.monthDay}</p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={nth}
                    onChange={(e) => setNth(Number(e.target.value))}
                    className="flex h-9 rounded-md border border-muted-foreground/70 bg-background px-2 text-xs text-foreground"
                  >
                    {NTH_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={nthWeekday}
                    onChange={(e) => setNthWeekday(Number(e.target.value))}
                    className="flex h-9 rounded-md border border-muted-foreground/70 bg-background px-2 text-xs text-foreground"
                  >
                    {DAY_OF_WEEK_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* End mode */}
          <div className="space-y-2">
            <Label className="text-xs font-medium">Kết thúc chuỗi</Label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['NEVER', 'Không kết thúc'],
                  ['UNTIL', 'Đến ngày'],
                  ['COUNT', 'Sau N lần'],
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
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
                  type="date"
                  value={until}
                  onChange={(e) => setUntil(e.target.value)}
                  className="mt-1"
                />
                {formErrors.until && (
                  <p className="mt-1 text-xs text-destructive">{formErrors.until}</p>
                )}
              </div>
            )}
            {endMode === 'COUNT' && (
              <div>
                <Input
                  type="number"
                  min={1}
                  max={730}
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                  className="mt-1"
                />
                {formErrors.count && (
                  <p className="mt-1 text-xs text-destructive">{formErrors.count}</p>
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
              {previewLoading ? 'Đang xem trước…' : 'Xem trước các lần lặp'}
            </Button>
            {selectedOccurrenceKey && (
              <Badge variant="proposed">Đang chọn lần: {selectedOccurrenceKey}</Badge>
            )}
          </div>

          {previewError && <p className="text-xs text-destructive">{previewError}</p>}

          {preview && (
            <div className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">
                  Xem trước ({preview.occurrences.length} lần đầu)
                </span>
                {preview.truncated && (
                  <span className="text-muted-foreground">Còn các lần tiếp theo</span>
                )}
              </div>
              {preview.droppedExceptions > 0 && (
                <div className="flex items-start gap-1.5 rounded-md border border-warning-border bg-warning-soft p-2 text-warning-soft-foreground">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Cảnh báo: Sửa quy tắc này sẽ làm mất {preview.droppedExceptions} thay đổi riêng
                    lẻ không còn khớp chuỗi mới.
                  </span>
                </div>
              )}
              {preview.occurrences.length === 0 ? (
                <p className="text-muted-foreground">Không có lần lặp nào được sinh ra.</p>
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
                          {formatInstantDisplay(occ.startAt, eventZone)} →{' '}
                          {formatInstantDisplay(occ.endAt, eventZone)}
                        </span>
                        {isEdit && (
                          <button
                            type="button"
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
                            {isPicked ? 'Đã chọn' : 'Chọn lần này'}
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
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={locationId} className="flex items-center gap-1 text-xs font-medium">
            <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
            Địa điểm (tùy chọn)
          </Label>
          <Input
            id={locationId}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Phòng / địa chỉ"
            disabled={isSubmitting}
            className="mt-1"
          />
        </div>
        <div>
          <Label htmlFor={urlId} className="flex items-center gap-1 text-xs font-medium">
            <Link2 aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
            Link đính kèm (tùy chọn)
          </Label>
          <Input
            id={urlId}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            disabled={isSubmitting}
            className="mt-1"
          />
          {formErrors.url && <p className="mt-1 text-xs text-destructive">{formErrors.url}</p>}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={noteId} className="text-xs font-medium">
            Mô tả (tùy chọn)
          </Label>
          <Input
            id={noteId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ghi chú thêm cho sự kiện"
            disabled={isSubmitting}
            className="mt-1"
          />
        </div>
        <div>
          <Label className="text-xs font-medium">Múi giờ sự kiện</Label>
          <select
            value={eventZone}
            onChange={(e) => setEventZone(e.target.value)}
            disabled={isSubmitting}
            className="mt-1 flex h-10 w-full rounded-md border border-muted-foreground/70 bg-background px-3 text-sm text-foreground"
          >
            {timezoneOptions(eventZone).map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Scope selector for recurring edits/deletes */}
      {isEdit && event.recurrenceType !== 'ONCE' && (
        <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
          <Label className="text-xs font-medium">Phạm vi áp dụng khi sửa / xóa</Label>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
            {(
              [
                ['THIS_ONLY', 'Chỉ lần này'],
                ['THIS_AND_FOLLOWING', 'Lần này và các lần sau'],
                ['ALL', 'Toàn bộ chuỗi'],
              ] as const
            ).map(([scopeVal, label]) => {
              const disabled = scopeVal !== 'ALL' && !selectedOccurrenceKey
              return (
                <button
                  key={scopeVal}
                  type="button"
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
              Bấm &quot;Xem trước các lần lặp&quot; rồi chọn một lần cụ thể để mở khóa tùy chọn
              &quot;Chỉ lần này&quot; và &quot;Lần này và các lần sau&quot;.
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
                Xóa sự kiện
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
                  Xác nhận xóa
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={() => setConfirmDelete(false)}
                >
                  Hủy xóa
                </Button>
              </div>
            ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
            Hủy
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            <Save aria-hidden="true" className="h-4 w-4" />
            {isSubmitting ? 'Đang lưu…' : 'Lưu sự kiện'}
          </Button>
        </div>
      </div>
    </form>
  )
}
