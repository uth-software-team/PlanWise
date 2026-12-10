import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { NativeSelect } from '@/components/ui/native-select'
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import { AlertCircle, CalendarPlus, ListTodo, Plus, Save } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fieldDescribedBy, fieldErrorId } from '@/components/ui/field'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { listAcceptedAssignments } from '@/features/assignments/api/assignmentsApi'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { listTasks } from '@/features/tasks/api/taskApi'
import { deadlineFromInput } from '@/features/tasks/taskTime'
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  TASK_CATEGORIES,
  TASK_PRIORITIES,
  type TaskCategory,
  type TaskPriority,
} from '@/features/tasks/types'
import { getAuthToken } from '@/lib/apiClient'
import { toZonedLocalInput } from '@/lib/zoned-time'
import type { ManualActionResult } from '../api/scheduleApi'
import { resolveFormInput, validateManualRange, type FormInput } from '../calendarTime'
import type { ManualSessionRequest, ManualTaskSessionRequest } from '../types'

export type ManualDialogMode = 'existing-task' | 'new-task'

interface EligibleTaskOption {
  taskId: number
  title: string
  sourceLabel: string
  estimatedDurationMinutes: number | null
}

interface ManualScheduleDialogProps {
  open: boolean
  initialStartIso: string
  initialEndIso: string
  timeZone: string
  isBusy: boolean
  focusFallback?: () => HTMLElement | null
  onClose: () => void
  onPlaceExistingTask: (request: ManualSessionRequest) => Promise<ManualActionResult>
  onCreateTaskWithSession: (request: ManualTaskSessionRequest) => Promise<ManualActionResult>
  onSwitchToPersonalEvent: (startIso: string, endIso: string) => void
}

function fieldProblem(input: FormInput, label: string): string | null {
  if (input.kind === 'missing') {
    return i18n.t('manualScheduleDialog.labelGioNayKhongTon', { label })
  }
  if (input.kind === 'invalid')
    return i18n.t('manualScheduleDialog.labelGioNhapKhongHop', { label })
  return null
}

export function ManualScheduleDialog({
  open,
  initialStartIso,
  initialEndIso,
  timeZone,
  isBusy,
  focusFallback,
  onClose,
  onPlaceExistingTask,
  onCreateTaskWithSession,
  onSwitchToPersonalEvent,
}: ManualScheduleDialogProps) {
  const { t } = useTranslation()
  return (
    <GroupDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isBusy) onClose()
      }}
      title={t('manualScheduleDialog.datLichVaoKhungGio')}
      description={t('manualScheduleDialog.chonXepCongViecCo', { timeZone })}
      focusFallback={focusFallback}
    >
      {open && (
        <ManualScheduleBody
          key={`${initialStartIso}:${initialEndIso}:${timeZone}`}
          initialStartIso={initialStartIso}
          initialEndIso={initialEndIso}
          timeZone={timeZone}
          isBusy={isBusy}
          onClose={onClose}
          onPlaceExistingTask={onPlaceExistingTask}
          onCreateTaskWithSession={onCreateTaskWithSession}
          onSwitchToPersonalEvent={onSwitchToPersonalEvent}
        />
      )}
    </GroupDialog>
  )
}

function ManualScheduleBody({
  initialStartIso,
  initialEndIso,
  timeZone,
  isBusy,
  onClose,
  onPlaceExistingTask,
  onCreateTaskWithSession,
  onSwitchToPersonalEvent,
}: Omit<ManualScheduleDialogProps, 'open' | 'focusFallback'>) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<ManualDialogMode>('existing-task')
  const [startLocal, setStartLocal] = useState(() => toZonedLocalInput(initialStartIso, timeZone))
  const [endLocal, setEndLocal] = useState(() => toZonedLocalInput(initialEndIso, timeZone))

  // Eligible tasks for existing-task mode
  const [tasks, setTasks] = useState<EligibleTaskOption[]>([])
  const [tasksLoading, setTasksLoading] = useState(true)
  const [tasksError, setTasksError] = useState<string | null>(null)
  const [selectedTaskId, setSelectedTaskId] = useState<string>('')

  // New task fields for new-task mode
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM')
  const [category, setCategory] = useState<TaskCategory>('STUDY')
  const [estimatedMinutes, setEstimatedMinutes] = useState('60')
  const [deadlineLocal, setDeadlineLocal] = useState('')

  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const startId = useId()
  const endId = useId()
  const taskSelectId = useId()
  const titleId = useId()
  const descId = useId()
  const estId = useId()
  const deadlineId = useId()
  const priorityId = useId()
  const categoryId = useId()

  useEffect(() => {
    let active = true
    const token = getAuthToken()

    Promise.all([
      listTasks({ status: 'TODO', size: 50 }),
      listTasks({ status: 'IN_PROGRESS', size: 50 }),
      listAcceptedAssignments(),
    ])
      .then(([todoPage, inProgressPage, accepted]) => {
        if (!active || getAuthToken() !== token) return
        const map = new Map<number, EligibleTaskOption>()
        for (const row of [...todoPage.content, ...inProgressPage.content]) {
          map.set(row.id, {
            taskId: row.id,
            title: row.title,
            sourceLabel: t('manualScheduleDialog.caNhan'),
            estimatedDurationMinutes: row.estimatedDurationMinutes,
          })
        }
        for (const a of accepted) {
          const taskId = a.task?.taskId
          const taskStatus = a.task?.taskStatus
          if (
            typeof taskId === 'number' &&
            (taskStatus === 'TODO' || taskStatus === 'IN_PROGRESS') &&
            !map.has(taskId)
          ) {
            map.set(taskId, {
              taskId,
              title: a.task?.title ?? t('manualScheduleDialog.congViecNhomTaskid', { taskId }),
              sourceLabel: t('manualScheduleDialog.nhomDaNhan'),
              estimatedDurationMinutes: null,
            })
          }
        }
        const list = Array.from(map.values())
        setTasks(list)
        if (list.length > 0) {
          setSelectedTaskId((prev) => prev || String(list[0].taskId))
        }
      })
      .catch(() => {
        if (!active || getAuthToken() !== token) return
        setTasksError(t('manualScheduleDialog.khongTaiDuocDanhSach'))
      })
      .finally(() => {
        if (active && getAuthToken() === token) setTasksLoading(false)
      })

    return () => {
      active = false
    }
  }, [t])

  const startInput = resolveFormInput(startLocal, initialStartIso, timeZone)
  const endInput = resolveFormInput(endLocal, initialEndIso, timeZone)

  const rangeCheck = useMemo(() => {
    if (!('iso' in startInput) || !('iso' in endInput)) return null
    return validateManualRange(startInput.iso, endInput.iso, timeZone)
  }, [startInput, endInput, timeZone])

  function handleSwitchToEvent() {
    const startIso = 'iso' in startInput ? startInput.iso : initialStartIso
    const endIso = 'iso' in endInput ? endInput.iso : initialEndIso
    onSwitchToPersonalEvent(startIso, endIso)
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (isBusy) return
    setSubmitError(null)
    setFieldErrors({})

    const timeProblem =
      fieldProblem(startInput, t('manualScheduleDialog.gioBatDau')) ??
      fieldProblem(endInput, t('manualScheduleDialog.gioKetThuc'))
    if (timeProblem || !('iso' in startInput) || !('iso' in endInput)) {
      setSubmitError(timeProblem ?? t('manualScheduleDialog.khoangThoiGianKhongHop'))
      return
    }

    const check = validateManualRange(startInput.iso, endInput.iso, timeZone)
    if (!check.ok) {
      setSubmitError(check.message ?? t('manualScheduleDialog.khoangThoiGianKhongHop'))
      return
    }

    if (mode === 'existing-task') {
      const taskId = Number(selectedTaskId)
      if (!Number.isSafeInteger(taskId) || taskId <= 0) {
        setFieldErrors({ taskId: t('manualScheduleDialog.vuiLongChonMotCong') })
        return
      }
      const res = await onPlaceExistingTask({
        taskId,
        startAt: startInput.iso,
        endAt: endInput.iso,
      })
      if (res.ok) {
        onClose()
      } else {
        setSubmitError(res.error)
        setFieldErrors(res.fieldErrors)
      }
      return
    }

    const nextErrors: Record<string, string> = {}
    const trimmedTitle = title.trim()
    if (!trimmedTitle) nextErrors.title = t('manualScheduleDialog.tieuDeCongViecKhong')
    else if (trimmedTitle.length > 255) nextErrors.title = t('manualScheduleDialog.tieuDeToiDa255')

    const est = Number(estimatedMinutes)
    if (!estimatedMinutes.trim() || !Number.isInteger(est) || est <= 0) {
      nextErrors.estimatedDurationMinutes = t('manualScheduleDialog.thoiLuongUocTinhPhai')
    }

    let deadlineIso: string | null = null
    if (deadlineLocal.trim()) {
      deadlineIso = deadlineFromInput(deadlineLocal, timeZone)
      if (!deadlineIso) {
        nextErrors.deadline = t('manualScheduleDialog.hanChotKhongHopLe', { timeZone })
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      return
    }

    const res = await onCreateTaskWithSession({
      task: {
        title: trimmedTitle,
        description: description.trim(),
        deadline: deadlineIso,
        priority,
        category,
        estimatedDurationMinutes: est,
      },
      startAt: startInput.iso,
      endAt: endInput.iso,
    })
    if (res.ok) {
      onClose()
    } else {
      setSubmitError(res.error)
      setFieldErrors(res.fieldErrors)
    }
  }

  return (
    <Tabs
      value={mode}
      onValueChange={(value) => {
        setMode(value as ManualDialogMode)
        setSubmitError(null)
        setFieldErrors({})
      }}
    >
      {/* Mode switcher: existing task | new task + slot (tabs); personal event opens another dialog */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <TabsList
          aria-label={t('manualScheduleDialog.loaiMucLich')}
          className="grid grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-2"
        >
          <TabsTrigger value="existing-task" className="gap-1.5 px-3 text-xs">
            <ListTodo aria-hidden="true" className="h-3.5 w-3.5" />
            {t('manualScheduleDialog.xepTaskCoSan')}
          </TabsTrigger>
          <TabsTrigger value="new-task" className="gap-1.5 px-3 text-xs">
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
            {t('manualScheduleDialog.taoTaskLich')}
          </TabsTrigger>
        </TabsList>
        <button
          type="button"
          onClick={handleSwitchToEvent}
          className="flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <CalendarPlus aria-hidden="true" className="h-3.5 w-3.5" />
          {t('manualScheduleDialog.taoSuKien')}
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={startId} className="text-xs font-medium">
              {t('manualScheduleDialog.batDauTimezone', { timeZone })}
            </Label>
            <Input
              id={startId}
              type="datetime-local"
              value={startLocal}
              onChange={(e) => setStartLocal(e.target.value)}
              disabled={isBusy}
              className="mt-1"
            />
          </div>
          <div>
            <Label htmlFor={endId} className="text-xs font-medium">
              {t('manualScheduleDialog.ketThucTimezone', { timeZone })}
            </Label>
            <Input
              id={endId}
              type="datetime-local"
              value={endLocal}
              onChange={(e) => setEndLocal(e.target.value)}
              disabled={isBusy}
              className="mt-1"
            />
          </div>
        </div>

        {rangeCheck && !rangeCheck.ok && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-xs text-destructive-soft-foreground"
          >
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium">
                {t('manualScheduleDialog.khoangThoiGianKhongHop2', {
                  rangeCheckIssue: rangeCheck.issue,
                })}
              </p>
              <p>{rangeCheck.message}</p>
            </div>
          </div>
        )}

        <p className="text-xs text-muted-foreground">{t('manualScheduleDialog.luuYNeuKhungGio')}</p>

        <TabsContent value="existing-task">
          <div>
            <Label htmlFor={taskSelectId} className="text-xs font-medium">
              {t('manualScheduleDialog.chonCongViecCaNhan')}
            </Label>
            {tasksLoading ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('manualScheduleDialog.dangTaiDanhSachCong')}
              </p>
            ) : tasksError ? (
              <p className="mt-1 text-xs text-destructive">{tasksError}</p>
            ) : tasks.length === 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('manualScheduleDialog.khongCoCongViecTodo')}
              </p>
            ) : (
              <NativeSelect
                id={taskSelectId}
                aria-invalid={fieldErrors.taskId ? true : undefined}
                aria-describedby={fieldDescribedBy(taskSelectId, undefined, fieldErrors.taskId)}
                value={selectedTaskId}
                onChange={(e) => setSelectedTaskId(e.target.value)}
                disabled={isBusy}
                className="mt-1"
              >
                {tasks.map((option) => (
                  <option key={option.taskId} value={String(option.taskId)}>
                    #{option.taskId} — {option.title} ({option.sourceLabel}
                    {option.estimatedDurationMinutes
                      ? t('manualScheduleDialog.testimateddurationminutesPhut', {
                          tEstimatedDurationMinutes: option.estimatedDurationMinutes,
                        })
                      : ''}
                    )
                  </option>
                ))}
              </NativeSelect>
            )}
            {fieldErrors.taskId && (
              <p id={fieldErrorId(taskSelectId)} className="mt-1 text-xs text-destructive">
                {fieldErrors.taskId}
              </p>
            )}
          </div>
        </TabsContent>
        <TabsContent value="new-task">
          <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
            <div>
              <Label htmlFor={titleId} className="text-xs font-medium">
                {t('manualScheduleDialog.tieuDeCongViec')}
              </Label>
              <Input
                id={titleId}
                aria-invalid={fieldErrors.title ? true : undefined}
                aria-describedby={fieldDescribedBy(titleId, undefined, fieldErrors.title)}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('manualScheduleDialog.viDuOnTapChuong')}
                disabled={isBusy}
                className="mt-1"
              />
              {fieldErrors.title && (
                <p id={fieldErrorId(titleId)} className="mt-1 text-xs text-destructive">
                  {fieldErrors.title}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor={descId} className="text-xs font-medium">
                {t('manualScheduleDialog.moTa')}
              </Label>
              <Input
                id={descId}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('manualScheduleDialog.ghiChuNganTuyChon')}
                disabled={isBusy}
                className="mt-1"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor={priorityId} className="text-xs font-medium">
                  {t('manualScheduleDialog.doUuTien')}
                </Label>
                <NativeSelect
                  id={priorityId}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TaskPriority)}
                  disabled={isBusy}
                  className="mt-1"
                >
                  {TASK_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div>
                <Label htmlFor={categoryId} className="text-xs font-medium">
                  {t('manualScheduleDialog.danhMuc')}
                </Label>
                <NativeSelect
                  id={categoryId}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as TaskCategory)}
                  disabled={isBusy}
                  className="mt-1"
                >
                  {TASK_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor={estId} className="text-xs font-medium">
                  {t('manualScheduleDialog.thoiLuongUocTinhPhut')}
                </Label>
                <Input
                  id={estId}
                  aria-invalid={fieldErrors.estimatedDurationMinutes ? true : undefined}
                  aria-describedby={fieldDescribedBy(
                    estId,
                    undefined,
                    fieldErrors.estimatedDurationMinutes,
                  )}
                  type="number"
                  min={1}
                  value={estimatedMinutes}
                  onChange={(e) => setEstimatedMinutes(e.target.value)}
                  disabled={isBusy}
                  className="mt-1"
                />
                {fieldErrors.estimatedDurationMinutes && (
                  <p id={fieldErrorId(estId)} className="mt-1 text-xs text-destructive">
                    {fieldErrors.estimatedDurationMinutes}
                  </p>
                )}
              </div>
              <div>
                <Label htmlFor={deadlineId} className="text-xs font-medium">
                  {t('manualScheduleDialog.hanChotTimezone', { timeZone })}
                </Label>
                <Input
                  id={deadlineId}
                  aria-invalid={fieldErrors.deadline ? true : undefined}
                  aria-describedby={fieldDescribedBy(deadlineId, undefined, fieldErrors.deadline)}
                  type="datetime-local"
                  value={deadlineLocal}
                  onChange={(e) => setDeadlineLocal(e.target.value)}
                  disabled={isBusy}
                  className="mt-1"
                />
                {fieldErrors.deadline && (
                  <p id={fieldErrorId(deadlineId)} className="mt-1 text-xs text-destructive">
                    {fieldErrors.deadline}
                  </p>
                )}
              </div>
            </div>
          </div>
        </TabsContent>

        {submitError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-xs text-destructive-soft-foreground"
          >
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={isBusy}>
            {t('manualScheduleDialog.huy')}
          </Button>
          <Button
            type="submit"
            disabled={isBusy || (mode === 'existing-task' && tasks.length === 0)}
          >
            <Save aria-hidden="true" className="h-4 w-4" />
            {isBusy ? t('manualScheduleDialog.dangLuu') : t('manualScheduleDialog.luuLich')}
          </Button>
        </div>
      </form>
    </Tabs>
  )
}
