import { useTranslation } from 'react-i18next'
import { NativeSelect } from '@/components/ui/native-select'
import { formatInstant } from '@/lib/datetime'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  Clock,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Trash2,
} from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { fieldDescribedBy, fieldErrorId } from '@/components/ui/field'
import { useCurrentUser } from '@/features/auth/session'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { fromZonedLocalInput, isValidTimeZone, toZonedLocalInput } from '@/lib/zoned-time'
import {
  createFixedEvent,
  deleteFixedEvent,
  listFixedEvents,
  updateFixedEvent,
} from '../api/availabilityApi'
import { availabilityErrorMessageOf, availabilityFieldErrorsOf } from '../errors'
import {
  DAY_OF_WEEK_OPTIONS,
  RECURRENCE_LABELS,
  getDayOfWeekLabel,
  type FixedEventRequest,
  type FixedEventResponse,
  type RecurrenceType,
} from '../types'

const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh'

function formatTimeDisplay(timeStr: string | null): string {
  return timeStr ? timeStr.slice(0, 5) : ''
}

function normalizeTimePayload(timeInput: string): string {
  const trimmed = timeInput.trim()
  return trimmed.length === 5 ? `${trimmed}:00` : trimmed
}

export function FixedEventsSection() {
  const { t } = useTranslation()
  const currentUserState = useCurrentUser()
  const rawTimeZone =
    currentUserState.status === 'ready' ? (currentUserState.user.timezone ?? '') : ''
  const profileTimeZone = isValidTimeZone(rawTimeZone) ? rawTimeZone : DEFAULT_TIME_ZONE

  const [events, setEvents] = useState<FixedEventResponse[]>([])
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [sessionAffectedWarning, setSessionAffectedWarning] = useState<string | null>(null)

  // Form dialog state
  const [modalOpen, setModalOpen] = useState<boolean>(false)
  const [editingEvent, setEditingEvent] = useState<FixedEventResponse | null>(null)

  const [title, setTitle] = useState<string>('')
  const [note, setNote] = useState<string>('')
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>('WEEKLY')
  const [dayOfWeek, setDayOfWeek] = useState<number>(1)
  const [startTime, setStartTime] = useState<string>('09:00')
  const [endTime, setEndTime] = useState<string>('11:00')
  const [startAtLocal, setStartAtLocal] = useState<string>('')
  const [endAtLocal, setEndAtLocal] = useState<string>('')
  const [effectiveFrom, setEffectiveFrom] = useState<string>('')
  const [effectiveUntil, setEffectiveUntil] = useState<string>('')

  const [formErrors, setFormErrors] = useState<Record<string, string>>({})
  const [formSubmitError, setFormSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false)

  // Delete dialog state
  const [deleteTarget, setDeleteTarget] = useState<FixedEventResponse | null>(null)
  const [isDeleting, setIsDeleting] = useState<boolean>(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const headingRef = useRef<HTMLHeadingElement | null>(null)

  const fetchEvents = useCallback(async () => {
    setIsLoading(true)
    setLoadError(null)
    try {
      const data = await listFixedEvents()
      setEvents(data)
    } catch (error) {
      setLoadError(availabilityErrorMessageOf(error))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => {
      void fetchEvents()
    })
  }, [fetchEvents])

  function openCreateModal() {
    setEditingEvent(null)
    setTitle('')
    setNote('')
    setRecurrenceType('WEEKLY')
    setDayOfWeek(1)
    setStartTime('09:00')
    setEndTime('11:00')
    setStartAtLocal('')
    setEndAtLocal('')
    setEffectiveFrom('')
    setEffectiveUntil('')
    setFormErrors({})
    setFormSubmitError(null)
    setModalOpen(true)
  }

  function openEditModal(event: FixedEventResponse) {
    setEditingEvent(event)
    setTitle(event.title)
    setNote(event.note ?? '')
    setRecurrenceType(event.recurrenceType)
    setDayOfWeek(event.dayOfWeek ?? 1)
    setStartTime(formatTimeDisplay(event.startTime) || '09:00')
    setEndTime(formatTimeDisplay(event.endTime) || '11:00')
    setStartAtLocal(event.startAt ? toZonedLocalInput(event.startAt, profileTimeZone) : '')
    setEndAtLocal(event.endAt ? toZonedLocalInput(event.endAt, profileTimeZone) : '')
    setEffectiveFrom(event.effectiveFrom ?? '')
    setEffectiveUntil(event.effectiveUntil ?? '')
    setFormErrors({})
    setFormSubmitError(null)
    setModalOpen(true)
  }

  function validateForm(): boolean {
    const errors: Record<string, string> = {}
    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      errors.title = t('fixedEventsSection.tieuDeSuKienKhong')
    } else if (trimmedTitle.length > 255) {
      errors.title = t('fixedEventsSection.tieuDeToiDa255')
    }

    if (recurrenceType === 'WEEKLY') {
      if (!startTime || !endTime) {
        errors.timeRange = t('fixedEventsSection.vuiLongNhapGioBat')
      } else if (startTime >= endTime) {
        errors.timeRange = t('fixedEventsSection.gioKetThucPhaiSau')
      }
    } else {
      const startIso = fromZonedLocalInput(startAtLocal.trim(), profileTimeZone)
      const endIso = fromZonedLocalInput(endAtLocal.trim(), profileTimeZone)
      if (!startIso || !endIso) {
        errors.instantRange = t('fixedEventsSection.vuiLongNhapDayDu')
      } else if (new Date(startIso).getTime() >= new Date(endIso).getTime()) {
        errors.instantRange = t('fixedEventsSection.thoiDiemKetThucPhai')
      }
    }

    if (effectiveFrom && effectiveUntil && effectiveFrom > effectiveUntil) {
      errors.effectiveRange = t('fixedEventsSection.ngayKetThucHieuLuc')
    }

    setFormErrors(errors)
    return Object.keys(errors).length === 0
  }

  async function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (isSubmitting) return
    setFormSubmitError(null)
    if (!validateForm()) return

    const trimmedNote = note.trim()
    const payload: FixedEventRequest =
      recurrenceType === 'WEEKLY'
        ? {
            title: title.trim(),
            note: trimmedNote ? trimmedNote : null,
            recurrenceType: 'WEEKLY',
            dayOfWeek,
            startTime: normalizeTimePayload(startTime),
            endTime: normalizeTimePayload(endTime),
            startAt: null,
            endAt: null,
            effectiveFrom: effectiveFrom || null,
            effectiveUntil: effectiveUntil || null,
          }
        : {
            title: title.trim(),
            note: trimmedNote ? trimmedNote : null,
            recurrenceType: 'ONCE',
            dayOfWeek: null,
            startTime: null,
            endTime: null,
            startAt: fromZonedLocalInput(startAtLocal.trim(), profileTimeZone),
            endAt: fromZonedLocalInput(endAtLocal.trim(), profileTimeZone),
            effectiveFrom: effectiveFrom || null,
            effectiveUntil: effectiveUntil || null,
          }

    setIsSubmitting(true)
    try {
      const saved =
        editingEvent !== null
          ? await updateFixedEvent(editingEvent.id, payload)
          : await createFixedEvent(payload)

      if (editingEvent !== null) {
        setEvents((prev) => prev.map((item) => (item.id === saved.id ? saved : item)))
      } else {
        setEvents((prev) => [...prev, saved])
      }

      if (saved.warnings.includes('SESSION_AFFECTED')) {
        setSessionAffectedWarning(t('fixedEventsSection.luuYSuKienCo', { savedTitle: saved.title }))
      } else {
        setSessionAffectedWarning(null)
      }

      setModalOpen(false)
    } catch (error) {
      setFormErrors(availabilityFieldErrorsOf(error))
      setFormSubmitError(availabilityErrorMessageOf(error))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || isDeleting) return
    setIsDeleting(true)
    setDeleteError(null)
    try {
      await deleteFixedEvent(deleteTarget.id)
      setEvents((prev) => prev.filter((item) => item.id !== deleteTarget.id))
      setDeleteTarget(null)
    } catch (error) {
      setDeleteError(availabilityErrorMessageOf(error))
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-semibold text-foreground focus:outline-none"
          >
            {t('fixedEventsSection.lichCoDinh')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('fixedEventsSection.cacLichHocLichHop')}{' '}
            <span className="font-medium text-foreground">{profileTimeZone}</span>
            {t('fixedEventsSection.heThongSe')}
          </p>
        </div>

        <Button type="button" size="sm" onClick={openCreateModal}>
          <Plus className="h-4 w-4" />
          {t('fixedEventsSection.themLichCoDinh')}
        </Button>
      </div>

      {sessionAffectedWarning && (
        <div
          role="status"
          className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-warning-border bg-warning-soft px-3.5 py-2.5 text-sm text-warning-soft-foreground"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <span>{sessionAffectedWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setSessionAffectedWarning(null)}
            className="text-xs font-medium underline-offset-4 hover:underline"
          >
            {t('fixedEventsSection.dong')}
          </button>
        </div>
      )}

      <div className="mt-5">
        {isLoading ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground"
          >
            <RefreshCw className="h-4 w-4 animate-spin text-primary" />
            <span>{t('fixedEventsSection.dangTaiDanhSachLich')}</span>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
          >
            <span className="text-destructive">{loadError}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void fetchEvents()}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('fixedEventsSection.thuLai')}
            </Button>
          </div>
        ) : events.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-muted/20 p-6 text-center">
            <p className="text-sm font-medium text-foreground">
              {t('fixedEventsSection.chuaCoLichCoDinh')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('fixedEventsSection.themCacBuoiHopCo')}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={openCreateModal}
            >
              <Plus className="h-3.5 w-3.5" />
              {t('fixedEventsSection.themLichCoDinhDau')}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {events.map((event) => (
              <article
                key={event.id}
                className="flex flex-col gap-3 rounded-lg border border-border p-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-foreground">{event.title}</h3>
                    <Badge variant={event.recurrenceType === 'WEEKLY' ? 'proposed' : 'neutral'}>
                      {event.recurrenceType === 'WEEKLY' ? (
                        <Repeat className="h-3 w-3" />
                      ) : (
                        <Calendar className="h-3 w-3" />
                      )}
                      {RECURRENCE_LABELS[event.recurrenceType]}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {event.recurrenceType === 'WEEKLY' && event.dayOfWeek !== null ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        <Clock className="h-3.5 w-3.5 text-primary" />
                        {getDayOfWeekLabel(event.dayOfWeek)}, {formatTimeDisplay(event.startTime)} –{' '}
                        {formatTimeDisplay(event.endTime)}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        <Clock className="h-3.5 w-3.5 text-primary" />
                        {formatInstant(event.startAt, profileTimeZone)} –{' '}
                        {formatInstant(event.endAt, profileTimeZone)} ({profileTimeZone})
                      </span>
                    )}

                    {(event.effectiveFrom || event.effectiveUntil) && (
                      <span>
                        {t('fixedEventsSection.effective', {
                          from: event.effectiveFrom ?? '...',
                          until: event.effectiveUntil ?? '...',
                        })}
                      </span>
                    )}
                  </div>

                  {event.note && event.note.trim() !== '' && (
                    <p className="text-xs text-muted-foreground">{event.note}</p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openEditModal(event)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {t('fixedEventsSection.sua')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setDeleteError(null)
                      setDeleteTarget(event)
                    }}
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {t('fixedEventsSection.xoa')}
                  </Button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      <GroupDialog
        open={modalOpen}
        onOpenChange={(open) => {
          if (!open && !isSubmitting) setModalOpen(false)
        }}
        title={
          editingEvent
            ? t('fixedEventsSection.chinhSuaLichCoDinh')
            : t('fixedEventsSection.themLichCoDinh')
        }
        description={t('fixedEventsSection.thietLapSuKienLap')}
        focusFallback={() => headingRef.current}
      >
        <div>
          <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-4" noValidate>
            {formSubmitError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{formSubmitError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="fixed-event-title">
                {t('fixedEventsSection.tieuDe')} <span className="text-destructive">*</span>
              </Label>
              <Input
                id="fixed-event-title"
                aria-invalid={formErrors.title ? true : undefined}
                aria-describedby={fieldDescribedBy(
                  'fixed-event-title',
                  undefined,
                  formErrors.title,
                )}
                value={title}
                maxLength={255}
                placeholder={t('fixedEventsSection.viDuHopNhomKham')}
                onChange={(e) => setTitle(e.target.value)}
              />
              {formErrors.title && (
                <p id={fieldErrorId('fixed-event-title')} className="text-sm text-destructive">
                  {formErrors.title}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label id="fixed-event-recurrence-label">
                {t('fixedEventsSection.kieuLapLai')} <span className="text-destructive">*</span>
              </Label>
              <div
                role="group"
                aria-labelledby="fixed-event-recurrence-label"
                className="grid grid-cols-2 gap-2"
              >
                {(['WEEKLY', 'ONCE'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={recurrenceType === type}
                    onClick={() => {
                      setRecurrenceType(type)
                      setFormErrors({})
                    }}
                    className={`flex h-10 cursor-pointer items-center justify-center gap-2 rounded-md border text-sm font-medium transition-colors ${
                      recurrenceType === type
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-muted-foreground/60 bg-background text-foreground hover:bg-muted'
                    }`}
                  >
                    {type === 'WEEKLY' ? (
                      <Repeat className="h-4 w-4" />
                    ) : (
                      <Calendar className="h-4 w-4" />
                    )}
                    {RECURRENCE_LABELS[type]}
                  </button>
                ))}
              </div>
            </div>

            {recurrenceType === 'WEEKLY' ? (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="fixed-event-dow">
                    {t('fixedEventsSection.thuTrongTuan')}{' '}
                    <span className="text-destructive">*</span>
                  </Label>
                  <NativeSelect
                    id="fixed-event-dow"
                    value={dayOfWeek}
                    onChange={(e) => setDayOfWeek(Number(e.target.value))}
                  >
                    {DAY_OF_WEEK_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </NativeSelect>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="fixed-event-start-time">
                      {t('fixedEventsSection.gioBatDau')}{' '}
                      <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="fixed-event-start-time"
                      aria-invalid={formErrors.startTime || formErrors.timeRange ? true : undefined}
                      aria-describedby={fieldDescribedBy(
                        'fixed-event-time',
                        undefined,
                        formErrors.timeRange ?? formErrors.startTime ?? formErrors.endTime,
                      )}
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="fixed-event-end-time">
                      {t('fixedEventsSection.gioKetThuc')}{' '}
                      <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="fixed-event-end-time"
                      aria-invalid={formErrors.endTime || formErrors.timeRange ? true : undefined}
                      aria-describedby={fieldDescribedBy(
                        'fixed-event-time',
                        undefined,
                        formErrors.timeRange ?? formErrors.startTime ?? formErrors.endTime,
                      )}
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                    />
                  </div>
                </div>
                {(formErrors.timeRange || formErrors.startTime || formErrors.endTime) && (
                  <p id={fieldErrorId('fixed-event-time')} className="text-sm text-destructive">
                    {formErrors.timeRange ?? formErrors.startTime ?? formErrors.endTime}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
                  <span>{t('fixedEventsSection.muiGioHoSoAp')}</span>
                  <span className="font-semibold text-foreground">{profileTimeZone}</span>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="fixed-event-start-at">
                      {t('fixedEventsSection.batDauLuc')}{' '}
                      <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="fixed-event-start-at"
                      aria-invalid={
                        formErrors.startAt || formErrors.instantRange ? true : undefined
                      }
                      aria-describedby={fieldDescribedBy(
                        'fixed-event-instant',
                        undefined,
                        formErrors.instantRange ?? formErrors.startAt ?? formErrors.endAt,
                      )}
                      type="datetime-local"
                      value={startAtLocal}
                      onChange={(e) => setStartAtLocal(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="fixed-event-end-at">
                      {t('fixedEventsSection.ketThucLuc')}{' '}
                      <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="fixed-event-end-at"
                      aria-invalid={formErrors.endAt || formErrors.instantRange ? true : undefined}
                      aria-describedby={fieldDescribedBy(
                        'fixed-event-instant',
                        undefined,
                        formErrors.instantRange ?? formErrors.startAt ?? formErrors.endAt,
                      )}
                      type="datetime-local"
                      value={endAtLocal}
                      onChange={(e) => setEndAtLocal(e.target.value)}
                    />
                  </div>
                </div>
                {(formErrors.instantRange || formErrors.startAt || formErrors.endAt) && (
                  <p id={fieldErrorId('fixed-event-instant')} className="text-sm text-destructive">
                    {formErrors.instantRange ?? formErrors.startAt ?? formErrors.endAt}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="fixed-event-eff-from">
                  {t('fixedEventsSection.hieuLucTuNgayTuy')}
                </Label>
                <Input
                  id="fixed-event-eff-from"
                  aria-invalid={formErrors.effectiveRange ? true : undefined}
                  aria-describedby={fieldDescribedBy(
                    'fixed-event-eff',
                    undefined,
                    formErrors.effectiveRange,
                  )}
                  type="date"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fixed-event-eff-until">
                  {t('fixedEventsSection.denHetNgayTuyChon')}
                </Label>
                <Input
                  id="fixed-event-eff-until"
                  aria-invalid={formErrors.effectiveRange ? true : undefined}
                  aria-describedby={fieldDescribedBy(
                    'fixed-event-eff',
                    undefined,
                    formErrors.effectiveRange,
                  )}
                  type="date"
                  value={effectiveUntil}
                  onChange={(e) => setEffectiveUntil(e.target.value)}
                />
              </div>
            </div>
            {formErrors.effectiveRange && (
              <p id={fieldErrorId('fixed-event-eff')} className="text-sm text-destructive">
                {formErrors.effectiveRange}
              </p>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="fixed-event-note">{t('fixedEventsSection.ghiChuRiengTu')}</Label>
              <Textarea
                id="fixed-event-note"
                rows={2}
                value={note}
                placeholder={t('fixedEventsSection.ghiChuCaNhanChi')}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting}
                onClick={() => setModalOpen(false)}
              >
                {t('fixedEventsSection.huy')}
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting
                  ? t('fixedEventsSection.dangLuu')
                  : editingEvent
                    ? t('fixedEventsSection.luuThayDoi')
                    : t('fixedEventsSection.themLichCoDinh')}
              </Button>
            </div>
          </form>
        </div>
      </GroupDialog>

      {/* Delete Confirmation Dialog */}
      <GroupDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleteTarget(null)
        }}
        title={t('fixedEventsSection.xoaLichCoDinh')}
        description={
          deleteTarget
            ? t('fixedEventsSection.banCoChacMuonXoa', { deleteTargetTitle: deleteTarget.title })
            : undefined
        }
        focusFallback={() => headingRef.current}
      >
        <div className="space-y-4">
          {deleteError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {deleteError}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
            >
              {t('fixedEventsSection.huy')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="focus-visible:ring-ring"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              {isDeleting ? t('fixedEventsSection.dangXoa') : t('fixedEventsSection.xacNhanXoa')}
            </Button>
          </div>
        </div>
      </GroupDialog>
    </div>
  )
}
