import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  CalendarClock,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCurrentUser } from '@/features/auth/session'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { formatConflictReason } from '@/features/schedule/api/scheduleApi'
import type { ScheduleConflictDetail } from '@/features/schedule/types'
import { formatTaskDateTime, resolveTaskTimeZone } from '@/features/tasks/taskTime'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  completedTaskReferenceId,
  NOTIFICATION_LINK_LABEL,
  NOTIFICATION_TYPE_LABEL,
  notificationLink,
  resolveCompletedTaskDestination,
  resolveScheduleConflict,
  scheduleConflictReferenceId,
  type AppNotification,
} from '../api/notificationsApi'
import {
  goToNotificationPage,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  openNotificationList,
  refreshNotifications,
  useNotifications,
  type ActionResult,
} from '../notificationStore'

const NETWORK = 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.'

function loadErrorText(error: unknown): string {
  return error instanceof ApiError
    ? `Không tải được thông báo (${error.status}). Vui lòng thử lại.`
    : NETWORK
}

function actionErrorText(result: ActionResult): string | null {
  if (result.status !== 'error') return null
  return result.error instanceof ApiError
    ? `Không thực hiện được (${result.error.status}). Vui lòng thử lại.`
    : NETWORK
}

function formatTime(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('vi-VN')
}

type ConflictDialogState =
  | { status: 'closed' }
  | { status: 'loading'; conflictId: number }
  | { status: 'ready'; conflict: ScheduleConflictDetail }
  | { status: 'error'; conflictId: number; message: string; retryable: boolean }

/** "Thông báo" (WP-1 + WP-5): the signed-in user's in-app notifications, newest first. */
export function NotificationsPage() {
  const token = useSyncExternalStore(subscribeToken, getToken)
  // The inner page is remounted for another account, so its messages and conflict dialog never carry over.
  return <NotificationList key={token ?? ''} />
}

function NotificationList() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { unread, list, busyIds, markingAll } = useNotifications()
  const currentUser = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    currentUser.status === 'ready' ? currentUser.user.timezone : undefined,
  )
  const [notice, setNotice] = useState<string | null>(null)
  const [resolvingId, setResolvingId] = useState<number | null>(null)
  const [conflictDialog, setConflictDialog] = useState<ConflictDialogState>({ status: 'closed' })
  const mountedRef = useRef(true)
  const conflictReqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    const stop = openNotificationList()
    return () => {
      mountedRef.current = false
      conflictReqRef.current += 1
      stop()
    }
  }, [])

  const loading = list.status === 'idle' || (list.status === 'loading' && list.items.length === 0)
  const hasPrevious = list.page > 0
  const hasNext = list.page + 1 < list.totalPages

  async function markOne(item: AppNotification & { id: number }) {
    setNotice(null)
    setNotice(actionErrorText(await markNotificationAsRead(item.id)))
  }

  async function markAll() {
    setNotice(null)
    setNotice(actionErrorText(await markAllNotificationsAsRead()))
  }

  async function openCompletedTask(notificationId: number, assignmentId: number) {
    if (resolvingId !== null) return
    setNotice(null)
    setResolvingId(notificationId)
    const result = await resolveCompletedTaskDestination(assignmentId)
    if (!mountedRef.current) return
    setResolvingId(null)
    if (result.status === 'ok') {
      navigate(result.url)
      return
    }
    if (result.status === 'stale') return
    if (result.kind === 'forbidden') {
      setNotice('Bạn không còn quyền trưởng nhóm để mở công việc này.')
    } else if (result.kind === 'not-found') {
      setNotice('Công việc hoặc phân công này không còn tồn tại.')
    } else {
      setNotice('Không thể mở chi tiết công việc lúc này. Vui lòng thử lại.')
    }
  }

  async function openScheduleConflict(conflictId: number) {
    const seq = ++conflictReqRef.current
    setNotice(null)
    // Clear any previously displayed conflict before starting the lookup so stale data is never shown.
    setConflictDialog({ status: 'loading', conflictId })
    const result = await resolveScheduleConflict(conflictId)
    if (!mountedRef.current || seq !== conflictReqRef.current) return
    if (result.status === 'stale') {
      setConflictDialog({ status: 'closed' })
      return
    }
    if (result.status === 'ok') {
      setConflictDialog({ status: 'ready', conflict: result.conflict })
      return
    }
    if (result.kind === 'forbidden') {
      setConflictDialog({
        status: 'error',
        conflictId,
        message: 'Bạn không có quyền xem xung đột lịch này.',
        retryable: false,
      })
    } else if (result.kind === 'not-found' || result.kind === 'invalid') {
      setConflictDialog({
        status: 'error',
        conflictId,
        message: 'Xung đột lịch này không còn tồn tại hoặc không thuộc tài khoản của bạn.',
        retryable: false,
      })
    } else {
      setConflictDialog({
        status: 'error',
        conflictId,
        message: 'Không tải được chi tiết xung đột lịch. Vui lòng thử lại.',
        retryable: true,
      })
    }
  }

  function closeConflictDialog() {
    conflictReqRef.current += 1
    setConflictDialog({ status: 'closed' })
  }

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-4xl">
      <PageHeader
        eyebrow={t('notifications.eyebrow')}
        title={t('notifications.title')}
        description={t('notifications.description')}
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              className="h-11 rounded-full"
              disabled={loading}
              onClick={() => void refreshNotifications()}
            >
              <RefreshCw aria-hidden="true" />
              {t('common.reload')}
            </Button>
            <Button
              type="button"
              className="h-11 rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet px-5 font-semibold text-white shadow-sm shadow-primary/20 hover:opacity-95"
              disabled={markingAll || !unread}
              onClick={() => void markAll()}
            >
              <CheckCheck aria-hidden="true" />
              {t('notifications.markAllRead')}
            </Button>
          </>
        }
      />

      <p
        role="status"
        aria-live="polite"
        className="mt-6 min-h-6 text-sm text-destructive-soft-foreground"
      >
        {notice}
      </p>

      {loading && (
        <div role="status" aria-live="polite" className="mt-4 space-y-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="rounded-2xl border border-border bg-card p-4 shadow-2xs">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-3 h-5 w-2/3" />
              <Skeleton className="mt-2 h-4 w-1/2" />
            </div>
          ))}
        </div>
      )}

      {list.status === 'error' && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive-border bg-destructive-soft p-4 text-destructive-soft-foreground"
        >
          <span>{loadErrorText(list.error)}</span>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => void refreshNotifications()}
          >
            Thử lại
          </Button>
        </div>
      )}

      {list.status === 'ready' && list.items.length === 0 && (
        <p className="mt-4 rounded-2xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {t('notifications.empty')}
        </p>
      )}

      {list.items.length > 0 && (
        <ul className="mt-4 space-y-3">
          {list.items.map((item) => {
            const id = item.id as number
            const link = notificationLink(item.type, item)
            const completedAssignmentId = completedTaskReferenceId(item)
            const conflictId = scheduleConflictReferenceId(item)
            return (
              <li
                key={id}
                className="rounded-2xl border border-border bg-card p-5 shadow-2xs transition-colors data-[read=false]:border-primary/35 data-[read=false]:bg-accent/35"
                data-read={item.isRead ? 'true' : 'false'}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    {NOTIFICATION_TYPE_LABEL[item.type ?? ''] && (
                      <div className="mb-1">
                        <Badge variant={item.type === 'TASK_OVERDUE' ? 'danger' : 'proposed'}>
                          {NOTIFICATION_TYPE_LABEL[item.type ?? '']}
                        </Badge>
                      </div>
                    )}
                    <h2 className="font-semibold text-foreground">{item.title}</h2>
                    {item.content && (
                      <p className="mt-1 text-sm break-words text-muted-foreground">
                        {item.content}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">
                      {formatTime(item.createdAt)}
                    </p>
                  </div>
                  {item.isRead ? (
                    <Badge variant="neutral">Đã đọc</Badge>
                  ) : (
                    <Badge variant="proposed">Chưa đọc</Badge>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {link && (
                    <Link
                      to={link}
                      className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-primary focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {NOTIFICATION_LINK_LABEL[item.type ?? ''] ?? 'Mở'}
                    </Link>
                  )}
                  {completedAssignmentId !== null && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={resolvingId !== null}
                      onClick={() => void openCompletedTask(id, completedAssignmentId)}
                    >
                      {resolvingId === id ? 'Đang mở…' : 'Xem chi tiết công việc'}
                    </Button>
                  )}
                  {conflictId !== null && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      onClick={() => void openScheduleConflict(conflictId)}
                    >
                      <AlertTriangle aria-hidden="true" className="h-4 w-4 text-warning" />
                      Xem xung đột lịch
                    </Button>
                  )}
                  {!item.isRead && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={busyIds.includes(id)}
                      onClick={() => void markOne({ ...item, id })}
                    >
                      Đánh dấu đã đọc
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {list.totalPages > 1 && (
        <nav
          aria-label="Phân trang thông báo"
          className="mt-6 flex items-center justify-between gap-3"
        >
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={!hasPrevious || list.status === 'loading'}
            onClick={() => void goToNotificationPage(list.page - 1)}
          >
            <ChevronLeft aria-hidden="true" />
            Trang trước
          </Button>
          <span className="text-sm text-muted-foreground">
            Trang {list.page + 1} / {list.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={!hasNext || list.status === 'loading'}
            onClick={() => void goToNotificationPage(list.page + 1)}
          >
            Trang sau
            <ChevronRight aria-hidden="true" />
          </Button>
        </nav>
      )}

      <GroupDialog
        open={conflictDialog.status !== 'closed'}
        onOpenChange={(open) => {
          if (!open) closeConflictDialog()
        }}
        title="Chi tiết xung đột lịch"
        description={
          conflictDialog.status === 'ready'
            ? `Xung đột #${conflictDialog.conflict.id}`
            : conflictDialog.status !== 'closed'
              ? `Xung đột #${conflictDialog.conflictId}`
              : undefined
        }
      >
        {conflictDialog.status === 'loading' && (
          <p role="status" className="text-sm text-muted-foreground">
            Đang tải chi tiết xung đột lịch…
          </p>
        )}

        {conflictDialog.status === 'error' && (
          <div role="alert" className="space-y-3">
            <p className="text-sm text-destructive">{conflictDialog.message}</p>
            <div className="flex justify-end gap-2">
              {conflictDialog.retryable && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  onClick={() => void openScheduleConflict(conflictDialog.conflictId)}
                >
                  <RefreshCw aria-hidden="true" />
                  Thử lại
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={closeConflictDialog}
              >
                Đóng
              </Button>
            </div>
          </div>
        )}

        {conflictDialog.status === 'ready' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {conflictDialog.conflict.status === 'ACTIVE' ? (
                <Badge variant="danger">Đang xung đột</Badge>
              ) : (
                <Badge variant="confirmed">Đã được giải quyết</Badge>
              )}
              <Badge variant="neutral">{conflictDialog.conflict.reasonCode}</Badge>
            </div>

            {conflictDialog.conflict.status === 'RESOLVED' && (
              <p
                role="status"
                className="rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground"
              >
                Xung đột này đã được giải quyết
                {conflictDialog.conflict.resolvedAt
                  ? ` vào ${formatTaskDateTime(conflictDialog.conflict.resolvedAt, timeZone, '')}`
                  : ''}
                .
              </p>
            )}

            <div className="space-y-2 rounded-md border border-border p-3 text-sm">
              <p className="font-medium text-foreground">
                {conflictDialog.conflict.taskTitle ??
                  `Công việc #${conflictDialog.conflict.taskId}`}
              </p>
              <p className="text-muted-foreground">
                {formatConflictReason(
                  conflictDialog.conflict.reasonCode,
                  conflictDialog.conflict.cause,
                )}
              </p>
              {conflictDialog.conflict.sessionStartAt && conflictDialog.conflict.sessionEndAt && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CalendarClock aria-hidden="true" className="h-4 w-4 text-primary" />
                  <span>
                    Phiên #{conflictDialog.conflict.sessionId}:{' '}
                    {formatTaskDateTime(conflictDialog.conflict.sessionStartAt, timeZone, '')} –{' '}
                    {formatTaskDateTime(conflictDialog.conflict.sessionEndAt, timeZone, '')} (
                    {timeZone})
                  </span>
                </p>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={closeConflictDialog}
              >
                Đóng
              </Button>
              <Button asChild className="h-11">
                <Link to="/schedule" onClick={closeConflictDialog}>
                  Mở lịch biểu
                </Link>
              </Button>
            </div>
          </div>
        )}
      </GroupDialog>
    </section>
  )
}
