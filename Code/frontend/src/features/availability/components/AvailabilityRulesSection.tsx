import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertCircle, Clock, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fieldDescribedBy, fieldErrorId } from '@/components/ui/field'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { cn } from '@/lib/utils'
import {
  createAvailabilityRule,
  deleteAvailabilityRule,
  listAvailabilityRules,
  updateAvailabilityRule,
} from '../api/availabilityApi'
import { availabilityErrorMessageOf, availabilityFieldErrorsOf } from '../errors'
import {
  DAY_OF_WEEK_OPTIONS,
  getDayOfWeekLabel,
  getDayOfWeekShortLabel,
  type AvailabilityRuleResponse,
} from '../types'

function formatTimeDisplay(timeStr: string): string {
  return timeStr ? timeStr.slice(0, 5) : ''
}

function normalizeTimePayload(timeInput: string): string {
  const trimmed = timeInput.trim()
  if (trimmed.length === 5) return `${trimmed}:00`
  return trimmed
}

export function AvailabilityRulesSection() {
  const { t } = useTranslation()
  const [rules, setRules] = useState<AvailabilityRuleResponse[]>([])
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyIds, setBusyIds] = useState<Set<number>>(() => new Set())

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState<boolean>(false)
  const [editingRule, setEditingRule] = useState<AvailabilityRuleResponse | null>(null)
  const [selectedDays, setSelectedDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [startTime, setStartTime] = useState<string>('08:00')
  const [endTime, setEndTime] = useState<string>('17:00')
  const [active, setActive] = useState<boolean>(true)
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})
  const [formSubmitError, setFormSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false)

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<AvailabilityRuleResponse | null>(null)
  const [isDeleting, setIsDeleting] = useState<boolean>(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const headingRef = useRef<HTMLHeadingElement | null>(null)

  const fetchRules = useCallback(async () => {
    setIsLoading(true)
    setLoadError(null)
    try {
      const data = await listAvailabilityRules()
      setRules(data)
    } catch (error) {
      setLoadError(availabilityErrorMessageOf(error))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => {
      void fetchRules()
    })
  }, [fetchRules])

  function openCreateModal() {
    setEditingRule(null)
    setSelectedDays([1, 2, 3, 4, 5])
    setStartTime('08:00')
    setEndTime('17:00')
    setActive(true)
    setFormErrors({})
    setFormSubmitError(null)
    setModalOpen(true)
  }

  function openEditModal(rule: AvailabilityRuleResponse) {
    setEditingRule(rule)
    setSelectedDays([rule.dayOfWeek])
    setStartTime(formatTimeDisplay(rule.startTime))
    setEndTime(formatTimeDisplay(rule.endTime))
    setActive(rule.active)
    setFormErrors({})
    setFormSubmitError(null)
    setModalOpen(true)
  }

  function toggleDaySelection(day: number) {
    if (editingRule !== null) {
      setSelectedDays([day])
      return
    }
    setSelectedDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    )
  }

  function validateForm(): boolean {
    const errors: Record<string, string> = {}
    if (selectedDays.length === 0) {
      errors.dayOfWeek = t('availabilityRulesSection.vuiLongChonItNhat')
    }
    if (!startTime || !endTime) {
      errors.timeRange = t('availabilityRulesSection.vuiLongNhapDayDu')
    } else if (startTime >= endTime) {
      errors.timeRange = t('availabilityRulesSection.gioKetThucPhaiSau')
    }
    setFormErrors(errors)
    return Object.keys(errors).length === 0
  }

  async function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (isSubmitting) return
    setFormSubmitError(null)
    if (!validateForm()) return

    setIsSubmitting(true)
    const createdList: AvailabilityRuleResponse[] = []
    const createdDays = new Set<number>()

    try {
      const normalizedStart = normalizeTimePayload(startTime)
      const normalizedEnd = normalizeTimePayload(endTime)

      if (editingRule !== null) {
        const updated = await updateAvailabilityRule(editingRule.id, {
          dayOfWeek: selectedDays[0],
          startTime: normalizedStart,
          endTime: normalizedEnd,
          active,
        })
        setRules((prev) =>
          prev
            .map((r) => (r.id === updated.id ? updated : r))
            .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime)),
        )
      } else {
        for (const day of selectedDays) {
          const created = await createAvailabilityRule({
            dayOfWeek: day,
            startTime: normalizedStart,
            endTime: normalizedEnd,
            active,
          })
          createdList.push(created)
          createdDays.add(day)
        }
      }
      setModalOpen(false)
    } catch (error) {
      setFormErrors(availabilityFieldErrorsOf(error))
      const baseMessage = availabilityErrorMessageOf(error)
      if (createdList.length > 0) {
        const savedLabels = createdList.map((r) => getDayOfWeekShortLabel(r.dayOfWeek)).join(', ')
        setSelectedDays((prev) => prev.filter((d) => !createdDays.has(d)))
        setFormSubmitError(
          t('availabilityRulesSection.daLuuQuyTacCho', { savedLabels, baseMessage }),
        )
      } else {
        setFormSubmitError(baseMessage)
      }
    } finally {
      if (createdList.length > 0) {
        setRules((prev) =>
          [...prev, ...createdList].sort(
            (a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime),
          ),
        )
      }
      setIsSubmitting(false)
    }
  }

  async function handleToggleActive(rule: AvailabilityRuleResponse) {
    if (busyIds.has(rule.id)) return
    setActionError(null)
    setBusyIds((prev) => new Set(prev).add(rule.id))
    try {
      const updated = await updateAvailabilityRule(rule.id, {
        dayOfWeek: rule.dayOfWeek,
        startTime: rule.startTime,
        endTime: rule.endTime,
        active: !rule.active,
      })
      setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
    } catch (error) {
      setActionError(availabilityErrorMessageOf(error))
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev)
        next.delete(rule.id)
        return next
      })
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || isDeleting) return
    setIsDeleting(true)
    setDeleteError(null)
    try {
      await deleteAvailabilityRule(deleteTarget.id)
      setRules((prev) => prev.filter((r) => r.id !== deleteTarget.id))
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
            {t('availabilityRulesSection.quyTacThoiGianRanh')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('availabilityRulesSection.xacDinhCacKhungGio')}
          </p>
        </div>

        <Button type="button" size="sm" onClick={openCreateModal}>
          <Plus className="h-4 w-4" />
          {t('availabilityRulesSection.themKhungGioRanh')}
        </Button>
      </div>

      {actionError && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      <div className="mt-5">
        {isLoading ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground"
          >
            <RefreshCw className="h-4 w-4 animate-spin text-primary" />
            <span>{t('availabilityRulesSection.dangTaiQuyTacThoi')}</span>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
          >
            <span className="text-destructive">{loadError}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void fetchRules()}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('availabilityRulesSection.thuLai')}
            </Button>
          </div>
        ) : rules.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-muted/20 p-6 text-center">
            <p className="text-sm font-medium text-foreground">
              {t('availabilityRulesSection.chuaCoQuyTacThoi')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('availabilityRulesSection.themKhungGioRanhVi')}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={openCreateModal}
            >
              <Plus className="h-3.5 w-3.5" />
              {t('availabilityRulesSection.taoQuyTacDauTien')}
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {rules.map((rule) => {
              const isBusy = busyIds.has(rule.id)
              return (
                <div
                  key={rule.id}
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors',
                    !rule.active && 'bg-muted/30 opacity-75',
                  )}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="min-w-24 text-sm font-semibold text-foreground">
                      {getDayOfWeekLabel(rule.dayOfWeek)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                      <Clock className="h-3.5 w-3.5 text-primary" />
                      {formatTimeDisplay(rule.startTime)} – {formatTimeDisplay(rule.endTime)}
                    </span>
                    <Badge variant={rule.active ? 'confirmed' : 'neutral'}>
                      {rule.active
                        ? t('availabilityRulesSection.dangBat')
                        : t('availabilityRulesSection.dangTat')}
                    </Badge>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void handleToggleActive(rule)}
                    >
                      {rule.active
                        ? t('availabilityRulesSection.tat')
                        : t('availabilityRulesSection.bat')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => openEditModal(rule)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      {t('availabilityRulesSection.sua')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => {
                        setDeleteError(null)
                        setDeleteTarget(rule)
                      }}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t('availabilityRulesSection.xoa')}
                    </Button>
                  </div>
                </div>
              )
            })}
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
          editingRule
            ? t('availabilityRulesSection.chinhSuaQuyTacThoi')
            : t('availabilityRulesSection.themQuyTacThoiGian')
        }
        description={
          editingRule
            ? t('availabilityRulesSection.capNhatNgayTrongTuan')
            : t('availabilityRulesSection.chonMotHoacNhieuNgay')
        }
        focusFallback={() => headingRef.current}
      >
        <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-4" noValidate>
          {formSubmitError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {formSubmitError}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label id="avail-rule-days-label">
                {t('availabilityRulesSection.ngayTrongTuan')}{' '}
                <span className="text-destructive">*</span>
              </Label>
              {editingRule === null && (
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setSelectedDays([1, 2, 3, 4, 5])}
                    className="font-medium text-primary hover:underline"
                  >
                    T2 – T6
                  </button>
                  <span className="text-muted-foreground">•</span>
                  <button
                    type="button"
                    onClick={() => setSelectedDays([1, 2, 3, 4, 5, 6, 7])}
                    className="font-medium text-primary hover:underline"
                  >
                    {t('availabilityRulesSection.caTuan')}
                  </button>
                </div>
              )}
            </div>

            <div
              role="group"
              aria-labelledby="avail-rule-days-label"
              aria-describedby={fieldDescribedBy(
                'avail-rule-days',
                undefined,
                formErrors.dayOfWeek,
              )}
              className="grid grid-cols-7 gap-1.5"
            >
              {DAY_OF_WEEK_OPTIONS.map((day) => {
                const isSelected = selectedDays.includes(day.value)
                return (
                  <button
                    key={day.value}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => toggleDaySelection(day.value)}
                    className={cn(
                      'flex h-10 cursor-pointer items-center justify-center rounded-md border text-xs font-semibold transition-colors',
                      isSelected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-muted-foreground/50 bg-background text-foreground hover:bg-muted',
                    )}
                  >
                    {day.shortLabel}
                  </button>
                )
              })}
            </div>
            {formErrors.dayOfWeek && (
              <p id={fieldErrorId('avail-rule-days')} className="text-sm text-destructive">
                {formErrors.dayOfWeek}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="avail-rule-start">
                {t('availabilityRulesSection.gioBatDau')}{' '}
                <span className="text-destructive">*</span>
              </Label>
              <Input
                id="avail-rule-start"
                aria-invalid={formErrors.startTime || formErrors.timeRange ? true : undefined}
                aria-describedby={fieldDescribedBy(
                  'avail-rule-time',
                  undefined,
                  formErrors.timeRange ?? formErrors.startTime ?? formErrors.endTime,
                )}
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="avail-rule-end">
                {t('availabilityRulesSection.gioKetThuc')}{' '}
                <span className="text-destructive">*</span>
              </Label>
              <Input
                id="avail-rule-end"
                aria-invalid={formErrors.endTime || formErrors.timeRange ? true : undefined}
                aria-describedby={fieldDescribedBy(
                  'avail-rule-time',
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
            <p id={fieldErrorId('avail-rule-time')} className="text-sm text-destructive">
              {formErrors.timeRange ?? formErrors.startTime ?? formErrors.endTime}
            </p>
          )}

          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="h-4 w-4 rounded border-muted-foreground text-primary focus:ring-ring"
            />
            <span>{t('availabilityRulesSection.kichHoatNgaySauKhi')}</span>
          </label>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => setModalOpen(false)}
            >
              {t('availabilityRulesSection.huy')}
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? t('availabilityRulesSection.dangLuu')
                : editingRule
                  ? t('availabilityRulesSection.luuThayDoi')
                  : t('availabilityRulesSection.themQuyTac')}
            </Button>
          </div>
        </form>
      </GroupDialog>

      {/* Delete Confirmation Dialog */}
      <GroupDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleteTarget(null)
        }}
        title={t('availabilityRulesSection.xoaQuyTacThoiGian')}
        description={
          deleteTarget
            ? t('availabilityRulesSection.banCoChacMuonXoa', {
                deleteTargetDayOfWeek: getDayOfWeekLabel(deleteTarget.dayOfWeek),
                deleteTargetStartTime: formatTimeDisplay(deleteTarget.startTime),
                deleteTargetEndTime: formatTimeDisplay(deleteTarget.endTime),
              })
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
              {t('availabilityRulesSection.huy')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="focus-visible:ring-ring"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              {isDeleting
                ? t('availabilityRulesSection.dangXoa')
                : t('availabilityRulesSection.xacNhanXoa')}
            </Button>
          </div>
        </div>
      </GroupDialog>
    </div>
  )
}
