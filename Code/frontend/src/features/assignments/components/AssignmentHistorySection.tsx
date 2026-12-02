import { useEffect } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink, History, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'
import type { GroupMember } from '@/features/groups/api/groupsApi'
import { formatTaskDateTime, resolveTaskTimeZone } from '@/features/tasks/taskTime'
import { ApiError } from '@/lib/apiClient'

import {
  ASSIGNMENT_STATUS_LABEL,
  TASK_STATUS_LABEL,
  labelOf,
  type AssignmentHistoryItem,
} from '../api/assignmentsApi'
import {
  goToGroupHistoryPage,
  goToMyHistoryPage,
  historyActorLabel,
  historyEventLabel,
  historyGroupNameOf,
  historyLiveTaskLink,
  historyReasonLabel,
  historyTaskTitleOf,
  openGroupHistory,
  openMyHistory,
  reloadGroupHistory,
  reloadMyHistory,
  useGroupHistory,
  useMyHistory,
  type HistoryErrorCode,
} from '../assignmentHistoryStore'

type Props =
  | {
      mode: 'personal'
      groupId?: never
      members?: never
    }
  | {
      mode: 'group'
      groupId: number
      members: readonly GroupMember[]
    }

function memberDisplayName(
  members: readonly GroupMember[] | undefined,
  userId: number | undefined,
): string | null {
  if (!members || userId === undefined) return null
  const found = members.find((member) => member.userId === userId)
  if (found?.fullName?.trim()) return found.fullName.trim()
  if (found?.email?.trim()) return found.email.trim()
  return `Thành viên #${userId}`
}

function errorMessageOf(
  mode: 'personal' | 'group',
  errorCode: HistoryErrorCode | undefined,
  error: unknown,
): string {
  if (errorCode === 'FORBIDDEN') {
    return mode === 'group'
      ? 'Chỉ trưởng nhóm mới có quyền xem lịch sử phân công của nhóm này.'
      : 'Bạn không có quyền xem lịch sử phân công này.'
  }
  if (errorCode === 'RESOURCE_NOT_FOUND') {
    return 'Nhóm này không còn tồn tại.'
  }
  if (error instanceof ApiError) {
    return `Không tải được lịch sử phân công (${error.status}). Vui lòng thử lại.`
  }
  return 'Không thể tải lịch sử phân công. Vui lòng thử lại.'
}

function formatMinutesParts(item: AssignmentHistoryItem): string[] {
  const parts: string[] = []
  if (typeof item.budgetMinutes === 'number' && Number.isFinite(item.budgetMinutes)) {
    parts.push(`Ngân sách: ${item.budgetMinutes} phút`)
  }
  if (typeof item.completedMinutes === 'number' && Number.isFinite(item.completedMinutes)) {
    parts.push(`Đã hoàn thành: ${item.completedMinutes} phút`)
  }
  if (typeof item.sessionMinutes === 'number' && Number.isFinite(item.sessionMinutes)) {
    parts.push(`Phiên: ${item.sessionMinutes} phút`)
  }
  return parts
}

/**
 * WP-6b Assignment History:
 * - `mode="personal"`: "Lịch sử của tôi" under `/tasks` (`GET /v1/assignments/history`).
 * - `mode="group"`: Leader-only history under `/groups/:groupId` (`GET /v1/groups/{groupId}/assignment-history`).
 */
export function AssignmentHistorySection(props: Props) {
  const myState = useMyHistory()
  const groupState = useGroupHistory()
  const currentUser = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    currentUser.status === 'ready' ? currentUser.user.timezone : undefined,
  )

  const isPersonal = props.mode === 'personal'
  const groupId = props.mode === 'group' ? props.groupId : null

  useEffect(() => {
    if (isPersonal) return openMyHistory()
    if (groupId !== null) return openGroupHistory(groupId)
    return undefined
  }, [isPersonal, groupId])

  const state = isPersonal ? myState : groupState
  const loading = state.status === 'idle' || state.status === 'loading'
  const blocked =
    state.status === 'error' &&
    (state.errorCode === 'FORBIDDEN' || state.errorCode === 'RESOURCE_NOT_FOUND')
  const lastPage = Math.max(state.totalPages - 1, 0)
  const headingId = isPersonal
    ? 'my-assignment-history-heading'
    : 'group-assignment-history-heading'

  function reload() {
    if (isPersonal) reloadMyHistory()
    else reloadGroupHistory()
  }

  function goToPage(page: number) {
    if (isPersonal) goToMyHistoryPage(page)
    else goToGroupHistoryPage(page)
  }

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={loading}
      className="mt-6 rounded-xl border border-border bg-card p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id={headingId}
            className="flex items-center gap-2 text-lg font-semibold text-foreground"
          >
            <History aria-hidden="true" className="size-5 text-primary" />
            {isPersonal ? 'Lịch sử của tôi' : 'Lịch sử phân công'}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
            {isPersonal
              ? 'Theo dõi các lần được giao việc và biến động trạng thái theo thứ tự mới nhất.'
              : 'Nhật ký phân công và thay đổi trạng thái trong nhóm (dành cho trưởng nhóm).'}
            {state.status === 'ready'
              ? ` · ${state.totalElements} bản ghi · Múi giờ ${timeZone}`
              : ''}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={loading || blocked}
          onClick={reload}
        >
          <RefreshCw aria-hidden="true" className={loading ? 'animate-spin' : undefined} />
          Tải lại
        </Button>
      </div>

      {loading && state.items.length === 0 && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          Đang tải lịch sử phân công…
        </p>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          <span>{errorMessageOf(props.mode, state.errorCode, state.error)}</span>
          {!blocked && (
            <Button type="button" variant="outline" className="h-11" onClick={reload}>
              Thử lại
            </Button>
          )}
        </div>
      )}

      {state.status === 'ready' && state.items.length === 0 && (
        <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Chưa có lịch sử phân công nào.
        </p>
      )}

      {state.items.length > 0 && (
        <ul className="mt-4 space-y-3">
          {state.items.map((item, index) => {
            const title = historyTaskTitleOf(item)
            const groupName = historyGroupNameOf(item)
            const liveLink = historyLiveTaskLink(item)
            const reasonLabel = historyReasonLabel(item.reasonCode)
            const minutesParts = formatMinutesParts(item)
            const assigneeName =
              props.mode === 'group' ? memberDisplayName(props.members, item.assigneeUserId) : null

            return (
              <li
                key={item.id ?? `${item.assignmentId ?? 'row'}-${item.seq ?? index}-${index}`}
                className="rounded-lg border border-border bg-background p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">{title}</span>
                      {item.assignmentId !== undefined && (
                        <Badge variant="neutral">
                          Phân công #{item.assignmentId}
                          {item.seq !== undefined ? ` · Lần #${item.seq}` : ''}
                        </Badge>
                      )}
                      <Badge variant="proposed">{historyEventLabel(item.eventType)}</Badge>
                    </div>

                    <p className="text-xs text-muted-foreground">
                      {isPersonal ? `Nhóm: ${groupName} · ` : ''}
                      {assigneeName ? `Người được giao: ${assigneeName} · ` : ''}
                      Thực hiện bởi: {historyActorLabel(item.actorType)} ·{' '}
                      {formatTaskDateTime(item.occurredAt, timeZone, 'Không rõ thời gian')}
                    </p>
                  </div>

                  {liveLink && (
                    <Link
                      to={liveLink}
                      className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                    >
                      Mở công việc
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                    </Link>
                  )}
                </div>

                {(item.fromStatus ||
                  item.toStatus ||
                  item.taskStatusBefore ||
                  item.taskStatusAfter) && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {(item.fromStatus || item.toStatus) && (
                      <span>
                        Phân công:{' '}
                        {item.fromStatus ? labelOf(ASSIGNMENT_STATUS_LABEL, item.fromStatus) : '—'}{' '}
                        → {item.toStatus ? labelOf(ASSIGNMENT_STATUS_LABEL, item.toStatus) : '—'}
                      </span>
                    )}
                    {(item.fromStatus || item.toStatus) &&
                      (item.taskStatusBefore || item.taskStatusAfter) &&
                      ' · '}
                    {(item.taskStatusBefore || item.taskStatusAfter) && (
                      <span>
                        Công việc:{' '}
                        {item.taskStatusBefore
                          ? labelOf(TASK_STATUS_LABEL, item.taskStatusBefore)
                          : '—'}{' '}
                        →{' '}
                        {item.taskStatusAfter
                          ? labelOf(TASK_STATUS_LABEL, item.taskStatusAfter)
                          : '—'}
                      </span>
                    )}
                  </p>
                )}

                {(reasonLabel || item.reasonText) && (
                  <p className="mt-2 text-sm text-foreground">
                    <span className="font-medium">Lý do: </span>
                    {reasonLabel}
                    {reasonLabel && item.reasonText ? ' — ' : ''}
                    {item.reasonText}
                  </p>
                )}

                {minutesParts.length > 0 && (
                  <p className="mt-1.5 text-xs text-muted-foreground">{minutesParts.join(' · ')}</p>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {state.totalPages > 1 && (
        <nav
          aria-label="Phân trang lịch sử phân công"
          className="mt-4 flex items-center justify-between gap-3"
        >
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={loading || state.page <= 0}
            onClick={() => goToPage(state.page - 1)}
          >
            <ChevronLeft aria-hidden="true" />
            Trang trước
          </Button>
          <span className="text-sm text-muted-foreground" aria-live="polite">
            Trang {state.page + 1} / {state.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={loading || state.page >= lastPage}
            onClick={() => goToPage(state.page + 1)}
          >
            Trang sau
            <ChevronRight aria-hidden="true" />
          </Button>
        </nav>
      )}
    </section>
  )
}
