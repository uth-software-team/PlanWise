import { useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import { AlertCircle, CalendarPlus, ListTodo, Plus, Save } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import { cn } from '@/lib/utils'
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
    return `${label}: giờ này không tồn tại ở múi giờ tài khoản do đổi giờ (DST).`
  }
  if (input.kind === 'invalid') return `${label}: giờ nhập không hợp lệ.`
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
  return (
    <GroupDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isBusy) onClose()
      }}
      title="Đặt lịch vào khung giờ"
      description={`Chọn xếp công việc có sẵn, tạo công việc mới kèm lịch, hoặc tạo sự kiện cá nhân (${timeZone}).`}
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
        for (const t of [...todoPage.content, ...inProgressPage.content]) {
          map.set(t.id, {
            taskId: t.id,
            title: t.title,
            sourceLabel: 'Cá nhân',
            estimatedDurationMinutes: t.estimatedDurationMinutes,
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
              title: a.task?.title ?? `Công việc nhóm #${taskId}`,
              sourceLabel: 'Nhóm (đã nhận)',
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
        setTasksError('Không tải được danh sách công việc đủ điều kiện.')
      })
      .finally(() => {
        if (active && getAuthToken() === token) setTasksLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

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
      fieldProblem(startInput, 'Giờ bắt đầu') ?? fieldProblem(endInput, 'Giờ kết thúc')
    if (timeProblem || !('iso' in startInput) || !('iso' in endInput)) {
      setSubmitError(timeProblem ?? 'Khoảng thời gian không hợp lệ.')
      return
    }

    const check = validateManualRange(startInput.iso, endInput.iso, timeZone)
    if (!check.ok) {
      setSubmitError(check.message ?? 'Khoảng thời gian không hợp lệ.')
      return
    }

    if (mode === 'existing-task') {
      const taskId = Number(selectedTaskId)
      if (!Number.isSafeInteger(taskId) || taskId <= 0) {
        setFieldErrors({ taskId: 'Vui lòng chọn một công việc để xếp lịch.' })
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
    if (!trimmedTitle) nextErrors.title = 'Tiêu đề công việc không được để trống.'
    else if (trimmedTitle.length > 255) nextErrors.title = 'Tiêu đề tối đa 255 ký tự.'

    const est = Number(estimatedMinutes)
    if (!estimatedMinutes.trim() || !Number.isInteger(est) || est <= 0) {
      nextErrors.estimatedDurationMinutes = 'Thời lượng ước tính phải là số nguyên lớn hơn 0 phút.'
    }

    let deadlineIso: string | null = null
    if (deadlineLocal.trim()) {
      deadlineIso = deadlineFromInput(deadlineLocal, timeZone)
      if (!deadlineIso) {
        nextErrors.deadline = `Hạn chót không hợp lệ hoặc không tồn tại ở múi giờ ${timeZone}.`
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
    <div className="space-y-4">
      {/* Mode switcher: existing task | new task + slot | personal event */}
      <div
        className="grid grid-cols-1 gap-2 sm:grid-cols-3"
        role="tablist"
        aria-label="Loại mục lịch"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'existing-task'}
          onClick={() => {
            setMode('existing-task')
            setSubmitError(null)
            setFieldErrors({})
          }}
          className={cn(
            'flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors',
            mode === 'existing-task'
              ? 'border-primary bg-accent text-accent-foreground'
              : 'border-border bg-card text-muted-foreground hover:text-foreground',
          )}
        >
          <ListTodo aria-hidden="true" className="h-3.5 w-3.5" />
          Xếp Task có sẵn
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'new-task'}
          onClick={() => {
            setMode('new-task')
            setSubmitError(null)
            setFieldErrors({})
          }}
          className={cn(
            'flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors',
            mode === 'new-task'
              ? 'border-primary bg-accent text-accent-foreground'
              : 'border-border bg-card text-muted-foreground hover:text-foreground',
          )}
        >
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          Tạo Task + lịch
        </button>
        <button
          type="button"
          onClick={handleSwitchToEvent}
          className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <CalendarPlus aria-hidden="true" className="h-3.5 w-3.5" />
          Tạo sự kiện
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={startId} className="text-xs font-medium">
              Bắt đầu ({timeZone})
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
              Kết thúc ({timeZone})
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
              <p className="font-medium">Khoảng thời gian không hợp lệ ({rangeCheck.issue})</p>
              <p>{rangeCheck.message}</p>
            </div>
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Lưu ý: Nếu khung giờ hợp lệ nhưng trùng lịch khác, ngoài giờ rảnh, sau hạn chót hoặc vượt
          thời lượng ước tính, hệ thống vẫn cho phép lưu và hiển thị cảnh báo tham khảo.
        </p>

        {mode === 'existing-task' ? (
          <div>
            <Label htmlFor={taskSelectId} className="text-xs font-medium">
              Chọn công việc (cá nhân hoặc nhóm đã nhận)
            </Label>
            {tasksLoading ? (
              <p className="mt-1 text-xs text-muted-foreground">Đang tải danh sách công việc…</p>
            ) : tasksError ? (
              <p className="mt-1 text-xs text-destructive">{tasksError}</p>
            ) : tasks.length === 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Không có công việc TODO / IN_PROGRESS nào. Hãy chuyển sang tab &quot;Tạo Task +
                lịch&quot;.
              </p>
            ) : (
              <select
                id={taskSelectId}
                value={selectedTaskId}
                onChange={(e) => setSelectedTaskId(e.target.value)}
                disabled={isBusy}
                className="mt-1 flex h-10 w-full rounded-md border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {tasks.map((t) => (
                  <option key={t.taskId} value={String(t.taskId)}>
                    #{t.taskId} — {t.title} ({t.sourceLabel}
                    {t.estimatedDurationMinutes ? ` · ${t.estimatedDurationMinutes} phút` : ''})
                  </option>
                ))}
              </select>
            )}
            {fieldErrors.taskId && (
              <p className="mt-1 text-xs text-destructive">{fieldErrors.taskId}</p>
            )}
          </div>
        ) : (
          <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
            <div>
              <Label htmlFor={titleId} className="text-xs font-medium">
                Tiêu đề công việc *
              </Label>
              <Input
                id={titleId}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ví dụ: Ôn tập chương 3"
                disabled={isBusy}
                className="mt-1"
              />
              {fieldErrors.title && (
                <p className="mt-1 text-xs text-destructive">{fieldErrors.title}</p>
              )}
            </div>

            <div>
              <Label htmlFor={descId} className="text-xs font-medium">
                Mô tả
              </Label>
              <Input
                id={descId}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ghi chú ngắn (tùy chọn)"
                disabled={isBusy}
                className="mt-1"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor={priorityId} className="text-xs font-medium">
                  Độ ưu tiên
                </Label>
                <select
                  id={priorityId}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TaskPriority)}
                  disabled={isBusy}
                  className="mt-1 flex h-10 w-full rounded-md border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {TASK_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor={categoryId} className="text-xs font-medium">
                  Danh mục
                </Label>
                <select
                  id={categoryId}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as TaskCategory)}
                  disabled={isBusy}
                  className="mt-1 flex h-10 w-full rounded-md border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {TASK_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor={estId} className="text-xs font-medium">
                  Thời lượng ước tính (phút) *
                </Label>
                <Input
                  id={estId}
                  type="number"
                  min={1}
                  value={estimatedMinutes}
                  onChange={(e) => setEstimatedMinutes(e.target.value)}
                  disabled={isBusy}
                  className="mt-1"
                />
                {fieldErrors.estimatedDurationMinutes && (
                  <p className="mt-1 text-xs text-destructive">
                    {fieldErrors.estimatedDurationMinutes}
                  </p>
                )}
              </div>
              <div>
                <Label htmlFor={deadlineId} className="text-xs font-medium">
                  Hạn chót ({timeZone})
                </Label>
                <Input
                  id={deadlineId}
                  type="datetime-local"
                  value={deadlineLocal}
                  onChange={(e) => setDeadlineLocal(e.target.value)}
                  disabled={isBusy}
                  className="mt-1"
                />
                {fieldErrors.deadline && (
                  <p className="mt-1 text-xs text-destructive">{fieldErrors.deadline}</p>
                )}
              </div>
            </div>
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

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={isBusy}>
            Hủy
          </Button>
          <Button
            type="submit"
            disabled={isBusy || (mode === 'existing-task' && tasks.length === 0)}
          >
            <Save aria-hidden="true" className="h-4 w-4" />
            {isBusy ? 'Đang lưu…' : 'Lưu lịch'}
          </Button>
        </div>
      </form>
    </div>
  )
}
