import { useTranslation } from 'react-i18next'
import { NativeSelect } from '@/components/ui/native-select'
import { useState, type FormEvent } from 'react'
import { CalendarPlus, RefreshCw, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fieldDescribedBy, fieldErrorId } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { resolveFormInput, validateManualRange } from '@/features/schedule/calendarTime'
import { toZonedLocalInput } from '@/lib/zoned-time'
import { isStaleVersionError, taskErrorMessageOf, taskFieldErrorsOf } from '../errors'
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  TASK_CATEGORIES,
  TASK_PRIORITIES,
  type TaskCategory,
  type TaskCreateRequest,
  type TaskPriority,
  type TaskResponse,
  type TaskUpdateRequest,
} from '../types'
import { deadlineFromInput, deadlineToInput } from '../taskTime'

interface TaskFormDialogProps {
  open: boolean
  mode: 'create' | 'edit'
  task: TaskResponse | null
  /** Account IANA zone: the deadline is read and shown in it (never the browser zone). */
  timeZone: string
  focusFallback?: () => HTMLElement | null
  onClose: () => void
  onCreate: (payload: TaskCreateRequest) => Promise<void>
  onCreateWithSchedule?: (payload: {
    task: TaskCreateRequest
    startAt: string
    endAt: string
  }) => Promise<void>
  onUpdate: (taskId: number, payload: TaskUpdateRequest) => Promise<void>
  onReloadLatest: (taskId: number) => Promise<void>
  /** Create mode only: the new task becomes a subtask of this task (the page adds parentTaskId). */
  parent?: { id: number; title: string } | null
}

function defaultSlotBounds(timeZone: string): { startLocal: string; endLocal: string } {
  const nextHourMs = Math.ceil((Date.now() + 60_000) / 3_600_000) * 3_600_000
  return {
    startLocal: toZonedLocalInput(new Date(nextHourMs).toISOString(), timeZone),
    endLocal: toZonedLocalInput(new Date(nextHourMs + 3_600_000).toISOString(), timeZone),
  }
}

export function TaskFormDialog({
  open,
  mode,
  task,
  timeZone,
  focusFallback,
  onClose,
  onCreate,
  onCreateWithSchedule,
  onUpdate,
  onReloadLatest,
  parent = null,
}: TaskFormDialogProps) {
  const { t } = useTranslation()
  const isEdit = mode === 'edit' && task !== null

  const [title, setTitle] = useState<string>(() => (isEdit ? task.title : ''))
  const [description, setDescription] = useState<string>(() => (isEdit ? task.description : ''))
  const [priority, setPriority] = useState<TaskPriority>(() => (isEdit ? task.priority : 'MEDIUM'))
  const [category, setCategory] = useState<TaskCategory>(() => (isEdit ? task.category : 'STUDY'))
  const [estimatedMinutes, setEstimatedMinutes] = useState<string>(() =>
    isEdit ? String(task.estimatedDurationMinutes) : '60',
  )
  const [actualMinutes, setActualMinutes] = useState<string>(() =>
    isEdit && task.actualDurationMinutes !== null ? String(task.actualDurationMinutes) : '',
  )
  const [deadlineLocal, setDeadlineLocal] = useState<string>(() =>
    isEdit ? deadlineToInput(task.deadline, timeZone) : '',
  )

  const [scheduleNow, setScheduleNow] = useState<boolean>(false)
  const [slotStartLocal, setSlotStartLocal] = useState<string>(
    () => defaultSlotBounds(timeZone).startLocal,
  )
  const [slotEndLocal, setSlotEndLocal] = useState<string>(
    () => defaultSlotBounds(timeZone).endLocal,
  )

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [staleConflict, setStaleConflict] = useState<boolean>(false)
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false)
  const [isReloading, setIsReloading] = useState<boolean>(false)

  function validateForm(): boolean {
    const nextErrors: Record<string, string> = {}
    const trimmedTitle = title.trim()

    if (!trimmedTitle) {
      nextErrors.title = t('taskFormDialog.tieuDeCongViecKhong')
    } else if (trimmedTitle.length > 255) {
      nextErrors.title = t('taskFormDialog.tieuDeToiDa255')
    }

    const est = Number(estimatedMinutes)
    if (!estimatedMinutes.trim() || !Number.isInteger(est) || est <= 0) {
      nextErrors.estimatedDurationMinutes = t('taskFormDialog.thoiLuongUocTinhPhai')
    }

    if (isEdit && actualMinutes.trim() !== '') {
      const actual = Number(actualMinutes)
      if (!Number.isInteger(actual) || actual < 0) {
        nextErrors.actualDurationMinutes = t('taskFormDialog.thoiLuongThucTePhai')
      }
    }

    if (deadlineLocal.trim() !== '' && deadlineFromInput(deadlineLocal, timeZone) === null) {
      nextErrors.deadline = t('taskFormDialog.hanChotKhongHopLe', { timeZone })
    }

    if (!isEdit && scheduleNow) {
      const startInput = resolveFormInput(slotStartLocal, null, timeZone)
      const endInput = resolveFormInput(slotEndLocal, null, timeZone)
      if (!('iso' in startInput)) {
        nextErrors.startAt =
          startInput.kind === 'missing'
            ? t('taskFormDialog.gioBatDauKhongTon')
            : t('taskFormDialog.gioBatDauKhongHop')
      }
      if (!('iso' in endInput)) {
        nextErrors.endAt =
          endInput.kind === 'missing'
            ? t('taskFormDialog.gioKetThucKhongTon')
            : t('taskFormDialog.gioKetThucKhongHop')
      }
      if ('iso' in startInput && 'iso' in endInput) {
        const range = validateManualRange(startInput.iso, endInput.iso, timeZone)
        if (!range.ok) {
          nextErrors.endAt = range.message ?? t('taskFormDialog.khoangThoiGianXepLich')
        }
      }
    }

    setFieldErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (isSubmitting || isReloading) return
    setFormError(null)
    if (!validateForm()) return

    const estimatedDurationMinutes = Number(estimatedMinutes)
    const deadline = deadlineLocal.trim() ? deadlineFromInput(deadlineLocal, timeZone) : null

    setIsSubmitting(true)
    try {
      if (isEdit) {
        const actualDurationMinutes = actualMinutes.trim() !== '' ? Number(actualMinutes) : null
        await onUpdate(task.id, {
          title: title.trim(),
          description: description.trim(),
          deadline,
          priority,
          category,
          estimatedDurationMinutes,
          actualDurationMinutes,
          version: task.version,
        })
      } else if (scheduleNow && onCreateWithSchedule) {
        const startInput = resolveFormInput(slotStartLocal, null, timeZone)
        const endInput = resolveFormInput(slotEndLocal, null, timeZone)
        if (!('iso' in startInput) || !('iso' in endInput)) {
          setIsSubmitting(false)
          return
        }
        await onCreateWithSchedule({
          task: {
            title: title.trim(),
            description: description.trim(),
            deadline,
            priority,
            category,
            estimatedDurationMinutes,
          },
          startAt: startInput.iso,
          endAt: endInput.iso,
        })
      } else {
        await onCreate({
          title: title.trim(),
          description: description.trim(),
          deadline,
          priority,
          category,
          estimatedDurationMinutes,
        })
      }
      onClose()
    } catch (error) {
      setFieldErrors(taskFieldErrorsOf(error))
      setFormError(taskErrorMessageOf(error))
      if (isStaleVersionError(error)) {
        setStaleConflict(true)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleReload() {
    if (!task || isSubmitting || isReloading) return
    setIsReloading(true)
    setFormError(null)
    try {
      await onReloadLatest(task.id)
      setStaleConflict(false)
    } catch (error) {
      setFormError(taskErrorMessageOf(error))
    } finally {
      setIsReloading(false)
    }
  }

  return (
    <GroupDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isSubmitting && !isReloading) onClose()
      }}
      title={
        isEdit
          ? t('taskFormDialog.chinhSuaCongViec')
          : parent
            ? t('taskHierarchy.createSubtaskOf', { title: parent.title })
            : t('taskFormDialog.taoCongViecMoi')
      }
      description={
        isEdit ? t('taskFormDialog.capNhatThongTinChi') : t('taskFormDialog.nhapThongTinCongViec')
      }
      focusFallback={focusFallback}
    >
      <div>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
          {formError && (
            <div
              role="alert"
              className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              <p>{formError}</p>
              {isEdit && staleConflict && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isReloading}
                  onClick={() => void handleReload()}
                >
                  <RefreshCw className={isReloading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
                  {t('taskFormDialog.taiBanMoiNhat')}
                </Button>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="task-form-title">
              {t('taskFormDialog.tieuDe')} <span className="text-destructive">*</span>
            </Label>
            <Input
              id="task-form-title"
              value={title}
              maxLength={255}
              placeholder={t('taskFormDialog.viDuOnTapMang')}
              aria-invalid={fieldErrors.title ? true : undefined}
              onChange={(e) => setTitle(e.target.value)}
            />
            {fieldErrors.title && <p className="text-sm text-destructive">{fieldErrors.title}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="task-form-description">{t('taskFormDialog.moTa')}</Label>
            <Textarea
              id="task-form-description"
              rows={3}
              value={description}
              placeholder={t('taskFormDialog.ghiChuChiTietHoac')}
              aria-invalid={fieldErrors.description ? true : undefined}
              aria-describedby={fieldDescribedBy(
                'task-form-description',
                undefined,
                fieldErrors.description,
              )}
              onChange={(e) => setDescription(e.target.value)}
            />
            {fieldErrors.description && (
              <p id={fieldErrorId('task-form-description')} className="text-sm text-destructive">
                {fieldErrors.description}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-form-priority">
                {t('taskFormDialog.mucDoUuTien')} <span className="text-destructive">*</span>
              </Label>
              <NativeSelect
                id="task-form-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
              >
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </NativeSelect>
              {fieldErrors.priority && (
                <p className="text-sm text-destructive">{fieldErrors.priority}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-form-category">
                {t('taskFormDialog.danhMuc')} <span className="text-destructive">*</span>
              </Label>
              <NativeSelect
                id="task-form-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as TaskCategory)}
              >
                {TASK_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </NativeSelect>
              {fieldErrors.category && (
                <p className="text-sm text-destructive">{fieldErrors.category}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="task-form-estimated">
                {t('taskFormDialog.thoiLuongUocTinhPhut')}{' '}
                <span className="text-destructive">*</span>
              </Label>
              <Input
                id="task-form-estimated"
                type="number"
                min={1}
                step={5}
                value={estimatedMinutes}
                aria-invalid={fieldErrors.estimatedDurationMinutes ? true : undefined}
                onChange={(e) => setEstimatedMinutes(e.target.value)}
              />
              {fieldErrors.estimatedDurationMinutes && (
                <p className="text-sm text-destructive">{fieldErrors.estimatedDurationMinutes}</p>
              )}
            </div>

            {isEdit && (
              <div className="space-y-1.5">
                <Label htmlFor="task-form-actual">{t('taskFormDialog.thoiLuongThucTePhut')}</Label>
                <Input
                  id="task-form-actual"
                  type="number"
                  min={0}
                  step={5}
                  placeholder={t('taskFormDialog.deTrongNeuChuaGhi')}
                  value={actualMinutes}
                  aria-invalid={fieldErrors.actualDurationMinutes ? true : undefined}
                  onChange={(e) => setActualMinutes(e.target.value)}
                />
                {fieldErrors.actualDurationMinutes && (
                  <p className="text-sm text-destructive">{fieldErrors.actualDurationMinutes}</p>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="task-form-deadline">{t('taskFormDialog.hanChotTuyChon')}</Label>
              {deadlineLocal && (
                <button
                  type="button"
                  onClick={() => setDeadlineLocal('')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                  {t('taskFormDialog.xoaHanChot')}
                </button>
              )}
            </div>
            <Input
              id="task-form-deadline"
              type="datetime-local"
              value={deadlineLocal}
              aria-invalid={fieldErrors.deadline ? true : undefined}
              aria-describedby="task-form-deadline-zone"
              onChange={(e) => setDeadlineLocal(e.target.value)}
            />
            <p id="task-form-deadline-zone" className="text-xs text-muted-foreground">
              {t('taskFormDialog.theoMuiGioTaiKhoan', { timeZone })}
            </p>
            {fieldErrors.deadline && (
              <p className="text-sm text-destructive">{fieldErrors.deadline}</p>
            )}
          </div>

          {!isEdit && onCreateWithSchedule && (
            <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={scheduleNow}
                  onChange={(e) => setScheduleNow(e.target.checked)}
                  className="h-4 w-4 rounded border-muted-foreground/70 accent-primary"
                />
                <CalendarPlus aria-hidden="true" className="h-4 w-4 text-primary" />
                <span>{t('taskFormDialog.xepLichNgay')}</span>
              </label>

              {scheduleNow && (
                <div className="space-y-2 pt-1">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="task-form-slot-start" className="text-xs font-medium">
                        {t('taskFormDialog.batDauTimezone', { timeZone })}
                      </Label>
                      <Input
                        id="task-form-slot-start"
                        type="datetime-local"
                        value={slotStartLocal}
                        onChange={(e) => setSlotStartLocal(e.target.value)}
                        aria-invalid={fieldErrors.startAt ? true : undefined}
                        className="mt-1"
                      />
                      {fieldErrors.startAt && (
                        <p className="mt-1 text-xs text-destructive">{fieldErrors.startAt}</p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="task-form-slot-end" className="text-xs font-medium">
                        {t('taskFormDialog.ketThucTimezone', { timeZone })}
                      </Label>
                      <Input
                        id="task-form-slot-end"
                        type="datetime-local"
                        value={slotEndLocal}
                        onChange={(e) => setSlotEndLocal(e.target.value)}
                        aria-invalid={fieldErrors.endAt ? true : undefined}
                        className="mt-1"
                      />
                      {fieldErrors.endAt && (
                        <p className="mt-1 text-xs text-destructive">{fieldErrors.endAt}</p>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t('taskFormDialog.congViecVaPhienDau')}
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={isSubmitting || isReloading}
            >
              {t('taskFormDialog.huy')}
            </Button>
            <Button type="submit" disabled={isSubmitting || isReloading}>
              {isSubmitting
                ? t('taskFormDialog.dangLuu')
                : isEdit
                  ? t('taskFormDialog.luuThayDoi')
                  : t('taskFormDialog.taoCongViec')}
            </Button>
          </div>
        </form>
      </div>
    </GroupDialog>
  )
}
