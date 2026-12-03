import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FilterX,
  ListTodo,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCurrentUser } from '@/features/auth/session'
import { refreshAccepted } from '@/features/assignments/acceptedTasksStore'
import { AcceptedTasksSection } from '@/features/assignments/components/AcceptedTasksSection'
import { AssignmentHistorySection } from '@/features/assignments/components/AssignmentHistorySection'
import { formatSessionWarning, scheduleApi } from '@/features/schedule/api/scheduleApi'
import type { SessionWarning } from '@/features/schedule/types'
import { getToken, subscribeToken } from '@/lib/auth-token'
import { cn } from '@/lib/utils'
import {
  changeTaskStatus,
  createTask,
  deleteTask,
  getTask,
  listTasks,
  updateTask,
} from '../api/taskApi'
import { taskErrorMessageOf } from '../errors'
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type PageResponse,
  type TaskCreateRequest,
  type TaskPriority,
  type TaskResponse,
  type TaskStatus,
  type TaskUpdateRequest,
} from '../types'
import { deadlineFromInput, formatTaskDateTime, resolveTaskTimeZone } from '../taskTime'
import { DeleteTaskDialog } from './DeleteTaskDialog'
import { CategoryBadge, OverdueBadge, PriorityBadge, StatusBadge } from './TaskBadges'
import { TaskDetailDialog } from './TaskDetailDialog'
import { TaskFormDialog } from './TaskFormDialog'

const PAGE_SIZE = 10

function parseTaskIdParam(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export function TasksPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTaskId = parseTaskIdParam(searchParams.get('taskId'))
  const current = useCurrentUser()
  // Account zone (fallback Asia/Ho_Chi_Minh) for deadlines and filters; the browser zone is never used.
  const timeZone = resolveTaskTimeZone(
    current.status === 'ready' ? current.user.timezone : undefined,
  )
  const [statusFilter, setStatusFilter] = useState<TaskStatus | ''>('')
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | ''>('')
  const [deadlineFromLocal, setDeadlineFromLocal] = useState<string>('')
  const [deadlineToLocal, setDeadlineToLocal] = useState<string>('')
  const [page, setPage] = useState<number>(0)

  const [pageData, setPageData] = useState<PageResponse<TaskResponse> | null>(null)
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [scheduleFeedback, setScheduleFeedback] = useState<{
    title: string
    warnings: SessionWarning[]
  } | null>(null)
  const [busyTaskIds, setBusyTaskIds] = useState<ReadonlySet<number>>(() => new Set())

  const [formModal, setFormModal] = useState<
    | { open: false }
    | { open: true; mode: 'create' | 'edit'; task: TaskResponse | null; key: number }
  >({ open: false })
  const [detailTask, setDetailTask] = useState<TaskResponse | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<TaskResponse | null>(null)
  const [isDeleting, setIsDeleting] = useState<boolean>(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deepLinkNotice, setDeepLinkNotice] = useState<{
    message: string
    retryable: boolean
  } | null>(null)
  const [deepLinkLoading, setDeepLinkLoading] = useState<boolean>(false)

  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const requestSeqRef = useRef<number>(0)
  const deepLinkSeqRef = useRef<number>(0)
  const contextEpochRef = useRef<number>(0)
  const modalCounterRef = useRef<number>(0)

  const isCurrentContext = useCallback((startToken: string | null, startEpoch: number): boolean => {
    return contextEpochRef.current === startEpoch && getToken() === startToken
  }, [])

  const hasActiveFilters =
    statusFilter !== '' ||
    priorityFilter !== '' ||
    deadlineFromLocal.trim() !== '' ||
    deadlineToLocal.trim() !== ''

  const fetchTasks = useCallback(async () => {
    // Filter bounds are wall-clock inputs read in the account zone.
    const from = deadlineFromInput(deadlineFromLocal, timeZone)
    const to = deadlineFromInput(deadlineToLocal, timeZone)
    if (from !== null && to !== null && Date.parse(from) > Date.parse(to)) {
      setIsLoading(false)
      setLoadError('Mốc hạn chót bắt đầu phải trước hoặc bằng mốc kết thúc.')
      return
    }

    const seq = ++requestSeqRef.current
    const startToken = getToken()
    const startEpoch = contextEpochRef.current
    setIsLoading(true)
    setLoadError(null)

    try {
      const response = await listTasks({
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        deadlineFrom: from ?? undefined,
        deadlineTo: to ?? undefined,
        page,
        size: PAGE_SIZE,
      })
      if (seq !== requestSeqRef.current || !isCurrentContext(startToken, startEpoch)) return
      setPageData(response)
      setDetailTask((prev) =>
        prev ? (response.content.find((item) => item.id === prev.id) ?? prev) : null,
      )
    } catch (error) {
      if (seq !== requestSeqRef.current || !isCurrentContext(startToken, startEpoch)) return
      setLoadError(taskErrorMessageOf(error))
    } finally {
      if (seq === requestSeqRef.current && isCurrentContext(startToken, startEpoch)) {
        setIsLoading(false)
      }
    }
  }, [
    statusFilter,
    priorityFilter,
    deadlineFromLocal,
    deadlineToLocal,
    timeZone,
    page,
    isCurrentContext,
  ])

  const clearRequestedTaskId = useCallback(() => {
    setSearchParams(
      (prev) => {
        if (!prev.has('taskId')) return prev
        const next = new URLSearchParams(prev)
        next.delete('taskId')
        return next
      },
      { replace: true },
    )
  }, [setSearchParams])

  const openTaskById = useCallback(
    async (taskId: number) => {
      const seq = ++deepLinkSeqRef.current
      const startToken = getToken()
      const startEpoch = contextEpochRef.current
      setDeepLinkLoading(true)
      setDeepLinkNotice(null)
      try {
        const fetched = await getTask(taskId)
        if (seq !== deepLinkSeqRef.current || !isCurrentContext(startToken, startEpoch)) return
        setDetailTask(fetched)
        clearRequestedTaskId()
      } catch (error) {
        if (seq !== deepLinkSeqRef.current || !isCurrentContext(startToken, startEpoch)) return
        const isUnavailable =
          error instanceof Error &&
          'status' in error &&
          (error.status === 403 || error.status === 404)
        if (isUnavailable) {
          clearRequestedTaskId()
          setDeepLinkNotice({
            message: 'Công việc này không còn khả dụng hoặc không thuộc tài khoản hiện tại.',
            retryable: false,
          })
        } else {
          setDeepLinkNotice({
            message: 'Không thể mở công việc từ thông báo lúc này. Vui lòng thử lại.',
            retryable: true,
          })
        }
      } finally {
        if (seq === deepLinkSeqRef.current && isCurrentContext(startToken, startEpoch)) {
          setDeepLinkLoading(false)
        }
      }
    },
    [clearRequestedTaskId, isCurrentContext],
  )

  useEffect(() => {
    if (requestedTaskId === null) return
    void Promise.resolve().then(() => openTaskById(requestedTaskId))
  }, [requestedTaskId, openTaskById])

  useEffect(() => {
    void Promise.resolve().then(() => {
      void fetchTasks()
    })
  }, [fetchTasks])

  // Reset only when the signed-in account really changes. subscribeToken reacts to the token key alone (never to
  // e.g. a theme change in another tab), so an open form keeps the user's input (review #87, item 3).
  const boundTokenRef = useRef<string | null>(getToken())
  useEffect(() => {
    return subscribeToken(() => {
      const next = getToken()
      if (next === boundTokenRef.current) return
      boundTokenRef.current = next
      contextEpochRef.current += 1
      requestSeqRef.current += 1
      deepLinkSeqRef.current += 1
      setPageData(null)
      setActionError(null)
      setDeepLinkNotice(null)
      setDeepLinkLoading(false)
      setBusyTaskIds(new Set())
      setFormModal({ open: false })
      setDetailTask(null)
      setDeleteTarget(null)
      // A DELETE of the old context never clears these itself (its `finally` sees a stale context): item 4.
      setIsDeleting(false)
      setDeleteError(null)
      setScheduleFeedback(null)
      void fetchTasks()
    })
  }, [fetchTasks])

  function openCreateModal() {
    modalCounterRef.current += 1
    setActionError(null)
    setFormModal({ open: true, mode: 'create', task: null, key: modalCounterRef.current })
  }

  function openEditModal(task: TaskResponse) {
    modalCounterRef.current += 1
    setActionError(null)
    setDetailTask(null)
    setFormModal({ open: true, mode: 'edit', task, key: modalCounterRef.current })
  }

  function resetFilters() {
    setStatusFilter('')
    setPriorityFilter('')
    setDeadlineFromLocal('')
    setDeadlineToLocal('')
    setPage(0)
    setActionError(null)
  }

  async function handleCreateTask(payload: TaskCreateRequest) {
    const startToken = getToken()
    const startEpoch = contextEpochRef.current
    await createTask(payload)
    if (!isCurrentContext(startToken, startEpoch)) return
    setScheduleFeedback(null)
    setPage(0)
    await fetchTasks()
  }

  async function handleCreateTaskWithSchedule(payload: {
    task: TaskCreateRequest
    startAt: string
    endAt: string
  }) {
    const startToken = getToken()
    const startEpoch = contextEpochRef.current
    const result = await scheduleApi.createManualTaskWithSession(payload)
    if (!isCurrentContext(startToken, startEpoch)) return
    setScheduleFeedback({
      title: result.session.taskTitle,
      warnings: result.warnings ?? [],
    })
    setPage(0)
    await fetchTasks()
  }

  async function handleUpdateTask(taskId: number, payload: TaskUpdateRequest) {
    const startToken = getToken()
    const startEpoch = contextEpochRef.current
    const updated = await updateTask(taskId, payload)
    if (!isCurrentContext(startToken, startEpoch)) return
    setPageData((prev) =>
      prev
        ? {
            ...prev,
            content: prev.content.map((item) => (item.id === updated.id ? updated : item)),
          }
        : prev,
    )
    await fetchTasks()
  }

  async function handleReloadLatestForForm(taskId: number) {
    const startToken = getToken()
    const startEpoch = contextEpochRef.current
    const latest = await getTask(taskId)
    if (!isCurrentContext(startToken, startEpoch)) return
    modalCounterRef.current += 1
    setFormModal({ open: true, mode: 'edit', task: latest, key: modalCounterRef.current })
    setPageData((prev) =>
      prev
        ? {
            ...prev,
            content: prev.content.map((item) => (item.id === latest.id ? latest : item)),
          }
        : prev,
    )
  }

  async function handleQuickStatusChange(task: TaskResponse, nextStatus: TaskStatus) {
    const startToken = getToken()
    const startEpoch = contextEpochRef.current
    setActionError(null)
    setBusyTaskIds((prev) => new Set(prev).add(task.id))
    try {
      const updated = await changeTaskStatus(task.id, {
        status: nextStatus,
        version: task.version,
      })
      if (!isCurrentContext(startToken, startEpoch)) return
      setPageData((prev) =>
        prev
          ? {
              ...prev,
              content: prev.content.map((item) => (item.id === updated.id ? updated : item)),
            }
          : prev,
      )
      setDetailTask((prev) => (prev && prev.id === updated.id ? updated : prev))
      await fetchTasks()
    } catch (error) {
      if (!isCurrentContext(startToken, startEpoch)) return
      setActionError(taskErrorMessageOf(error))
    } finally {
      if (isCurrentContext(startToken, startEpoch)) {
        setBusyTaskIds((prev) => {
          const next = new Set(prev)
          next.delete(task.id)
          return next
        })
      }
    }
  }

  async function handleConfirmDelete(task: TaskResponse) {
    const startToken = getToken()
    const startEpoch = contextEpochRef.current
    setIsDeleting(true)
    setDeleteError(null)
    try {
      await deleteTask(task.id)
      if (!isCurrentContext(startToken, startEpoch)) return
      setDeleteTarget(null)
      setDetailTask((prev) => (prev && prev.id === task.id ? null : prev))
      const remainingOnPage = (pageData?.content.length ?? 1) - 1
      if (remainingOnPage <= 0 && page > 0) {
        setPage((p) => Math.max(0, p - 1))
      } else {
        await fetchTasks()
      }
    } catch (error) {
      if (!isCurrentContext(startToken, startEpoch)) return
      setDeleteError(taskErrorMessageOf(error))
    } finally {
      if (isCurrentContext(startToken, startEpoch)) {
        setIsDeleting(false)
      }
    }
  }

  const tasks = pageData?.content ?? []
  const totalElements = pageData?.totalElements ?? 0
  const totalPages = pageData?.totalPages ?? 0

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-widest text-muted-foreground uppercase">
            {t('tasks.eyebrow')}
          </p>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="mt-2 text-3xl font-bold tracking-tight text-foreground focus:outline-none"
          >
            {t('tasks.title')}
          </h1>
          <p className="mt-2 text-muted-foreground">{t('tasks.description')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={isLoading}
            onClick={() => {
              void fetchTasks()
              void refreshAccepted()
            }}
          >
            <RefreshCw className={cn('h-4 w-4', isLoading && 'animate-spin')} />
            {t('common.reload')}
          </Button>
          <Button
            type="button"
            size="sm"
            className="rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet text-white shadow-sm shadow-primary/20 hover:opacity-95"
            onClick={openCreateModal}
          >
            <Plus className="h-4 w-4" />
            {t('tasks.createTask')}
          </Button>
        </div>
      </div>

      {/* Filters */}
      {deepLinkLoading && (
        <p role="status" className="text-sm text-muted-foreground">
          Đang mở chi tiết công việc từ thông báo…
        </p>
      )}

      {scheduleFeedback && (
        <div
          role="status"
          className="space-y-2 rounded-xl border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning-soft-foreground"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              Đã tạo &quot;{scheduleFeedback.title}&quot; và xếp lịch thủ công.{' '}
              <Link to="/schedule" className="underline hover:text-foreground">
                Xem trên Lịch biểu
              </Link>
            </span>
            <button
              type="button"
              onClick={() => setScheduleFeedback(null)}
              className="text-xs font-medium underline hover:text-foreground"
            >
              Đóng
            </button>
          </div>
          {scheduleFeedback.warnings.length > 0 && (
            <ul className="space-y-1 text-xs">
              {scheduleFeedback.warnings.map((w, idx) => (
                <li key={`${w.code}-${idx}`} className="flex items-start gap-1.5">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{formatSessionWarning(w)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {deepLinkNotice && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive-border bg-destructive-soft px-4 py-3 text-sm text-destructive-soft-foreground"
        >
          <span>{deepLinkNotice.message}</span>
          {deepLinkNotice.retryable && requestedTaskId !== null && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void openTaskById(requestedTaskId)}
            >
              Thử lại
            </Button>
          )}
        </div>
      )}

      <section
        aria-label="Bộ lọc công việc"
        className="rounded-2xl border border-border bg-card p-5 shadow-xs"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="filter-task-status">{t('tasks.filterStatus')}</Label>
            <select
              id="filter-task-status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as TaskStatus | '')
                setPage(0)
              }}
              className="h-10 w-full rounded-xl border border-muted-foreground/70 bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">{t('tasks.allStatuses')}</option>
              {TASK_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-task-priority">{t('tasks.filterPriority')}</Label>
            <select
              id="filter-task-priority"
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value as TaskPriority | '')
                setPage(0)
              }}
              className="h-10 w-full rounded-xl border border-muted-foreground/70 bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">{t('tasks.allPriorities')}</option>
              {TASK_PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {PRIORITY_LABELS[priority]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-deadline-from">Hạn chót từ</Label>
            <Input
              id="filter-deadline-from"
              type="datetime-local"
              value={deadlineFromLocal}
              onChange={(e) => {
                setDeadlineFromLocal(e.target.value)
                setPage(0)
              }}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="filter-deadline-to">Hạn chót đến</Label>
            <Input
              id="filter-deadline-to"
              type="datetime-local"
              value={deadlineToLocal}
              onChange={(e) => {
                setDeadlineToLocal(e.target.value)
                setPage(0)
              }}
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
          <span>
            {pageData
              ? `Hiển thị ${tasks.length} / ${totalElements} công việc`
              : 'Đang chuẩn bị danh sách...'}
          </span>
          {hasActiveFilters && (
            <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
              <FilterX className="h-3.5 w-3.5" />
              Đặt lại bộ lọc
            </Button>
          )}
        </div>
      </section>

      {/* Action-level Error Alert */}
      {actionError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setActionError(null)
              void fetchTasks()
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Tải lại danh sách
          </Button>
        </div>
      )}

      {/* Main Content States */}
      {isLoading && pageData === null ? (
        <div className="flex h-64 flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card p-6 text-center">
          <RefreshCw className="h-6 w-6 animate-spin text-primary" />
          <p className="text-sm font-medium text-muted-foreground">
            Đang tải danh sách công việc...
          </p>
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-8 text-center"
        >
          <AlertCircle className="h-8 w-8 text-destructive" />
          <div className="space-y-1">
            <p className="font-semibold text-destructive">Không thể tải danh sách công việc</p>
            <p className="text-sm text-muted-foreground">{loadError}</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void fetchTasks()}>
            <RefreshCw className="h-4 w-4" />
            Thử lại
          </Button>
        </div>
      ) : tasks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ListTodo className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-foreground">
              {hasActiveFilters
                ? 'Không có công việc phù hợp với bộ lọc'
                : 'Bạn chưa có công việc cá nhân nào'}
            </h2>
            <p className="max-w-md text-sm text-muted-foreground">
              {hasActiveFilters
                ? 'Thử thay đổi điều kiện lọc hoặc đặt lại bộ lọc để xem tất cả công việc.'
                : 'Tạo công việc đầu tiên cùng thời lượng ước tính và hạn chót để hệ thống sắp xếp lịch hợp lý.'}
            </p>
          </div>
          {hasActiveFilters ? (
            <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
              <FilterX className="h-4 w-4" />
              Đặt lại bộ lọc
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              Tạo công việc đầu tiên
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {tasks.map((task) => {
            const isTaskBusy = busyTaskIds.has(task.id)
            return (
              <article
                key={task.id}
                className={cn(
                  'rounded-xl border bg-card p-4 shadow-xs transition-colors',
                  task.overdue ? 'border-destructive/50' : 'border-border',
                )}
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setDetailTask(task)}
                        className="min-w-0 max-w-full text-left text-base font-semibold wrap-anywhere text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {task.title}
                      </button>
                      <OverdueBadge overdue={task.overdue} />
                      <PriorityBadge priority={task.priority} />
                      <CategoryBadge category={task.category} />
                      <StatusBadge status={task.status} />
                    </div>

                    {task.description.trim() && (
                      <p className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">
                        {task.description}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-0.5 text-xs text-muted-foreground">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5',
                          task.overdue && 'font-medium text-destructive',
                        )}
                      >
                        <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                        Hạn chót: {formatTaskDateTime(task.deadline, timeZone)}
                      </span>

                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        Ước tính: {task.estimatedDurationMinutes} phút
                        {task.actualDurationMinutes !== null &&
                          ` • Thực tế: ${task.actualDurationMinutes} phút`}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                    <select
                      aria-label={`Trạng thái của ${task.title}`}
                      value={task.status}
                      disabled={isTaskBusy}
                      onChange={(e) => {
                        const next = e.target.value as TaskStatus
                        if (next !== task.status) {
                          void handleQuickStatusChange(task, next)
                        }
                      }}
                      className="h-9 rounded-md border border-muted-foreground/70 bg-background px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {TASK_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {STATUS_LABELS[status]}
                        </option>
                      ))}
                    </select>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isTaskBusy}
                      onClick={() => setDetailTask(task)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Chi tiết
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isTaskBusy}
                      onClick={() => openEditModal(task)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Sửa
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isTaskBusy}
                      onClick={() => {
                        setDeleteError(null)
                        setDeleteTarget(task)
                      }}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Xóa
                    </Button>
                  </div>
                </div>
              </article>
            )
          })}

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
              <span className="text-muted-foreground">
                Trang <span className="font-semibold text-foreground">{page + 1}</span> /{' '}
                {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page <= 0 || isLoading}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Trang trước
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages - 1 || isLoading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Trang sau
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      {formModal.open && (
        <TaskFormDialog
          key={formModal.key}
          open={formModal.open}
          mode={formModal.mode}
          task={formModal.task}
          timeZone={timeZone}
          focusFallback={() => headingRef.current}
          onClose={() => setFormModal({ open: false })}
          onCreate={handleCreateTask}
          onCreateWithSchedule={handleCreateTaskWithSchedule}
          onUpdate={handleUpdateTask}
          onReloadLatest={handleReloadLatestForForm}
        />
      )}

      <TaskDetailDialog
        task={detailTask}
        isBusy={detailTask !== null && busyTaskIds.has(detailTask.id)}
        timeZone={timeZone}
        focusFallback={() => headingRef.current}
        onClose={() => setDetailTask(null)}
        onEdit={openEditModal}
        onDelete={(task) => {
          setDeleteError(null)
          setDeleteTarget(task)
        }}
        onStatusChange={handleQuickStatusChange}
      />

      <DeleteTaskDialog
        task={deleteTarget}
        isDeleting={isDeleting}
        errorMessage={deleteError}
        focusFallback={() => headingRef.current}
        onClose={() => {
          if (!isDeleting) {
            setDeleteTarget(null)
            setDeleteError(null)
          }
        }}
        onConfirm={handleConfirmDelete}
      />

      <AcceptedTasksSection />

      <AssignmentHistorySection mode="personal" />
    </div>
  )
}
