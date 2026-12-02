import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CheckCheck, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  completedTaskReferenceId,
  NOTIFICATION_LINK_LABEL,
  notificationLink,
  resolveCompletedTaskDestination,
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

/** "Thông báo" (WP-1): the signed-in user's in-app notifications, newest first. */
export function NotificationsPage() {
  const token = useSyncExternalStore(subscribeToken, getToken)
  // The inner page is remounted for another account, so its messages never carry over.
  return <NotificationList key={token ?? ''} />
}

function NotificationList() {
  const navigate = useNavigate()
  const { unread, list, busyIds, markingAll } = useNotifications()
  const [notice, setNotice] = useState<string | null>(null)
  const [resolvingId, setResolvingId] = useState<number | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    const stop = openNotificationList()
    return () => {
      mountedRef.current = false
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

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-4xl">
      <PageHeader
        eyebrow="Không gian cá nhân"
        title="Thông báo"
        description="Thông báo về việc được giao, lịch đề xuất và lời mời vào nhóm của bạn."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={loading}
              onClick={() => void refreshNotifications()}
            >
              <RefreshCw aria-hidden="true" />
              Tải lại
            </Button>
            <Button
              type="button"
              className="h-11"
              disabled={markingAll || !unread}
              onClick={() => void markAll()}
            >
              <CheckCheck aria-hidden="true" />
              Đánh dấu tất cả đã đọc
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
        <p role="status" className="mt-4 text-muted-foreground">
          Đang tải thông báo…
        </p>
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
        <p className="mt-4 rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Bạn chưa có thông báo nào.
        </p>
      )}

      {list.items.length > 0 && (
        <ul className="mt-4 space-y-3">
          {list.items.map((item) => {
            const id = item.id as number
            const link = notificationLink(item.type, item)
            const completedAssignmentId = completedTaskReferenceId(item)
            return (
              <li
                key={id}
                className="rounded-xl border border-border bg-card p-4"
                data-read={item.isRead ? 'true' : 'false'}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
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
    </section>
  )
}
