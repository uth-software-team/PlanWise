import i18n from 'i18next'
import type { components } from '@/api/schema'
import { getAssignmentDestination } from '@/features/assignments/api/assignmentsApi'
import { scheduleApi } from '@/features/schedule/api/scheduleApi'
import type { ScheduleConflictDetail } from '@/features/schedule/types'
import { ApiError, apiRequest } from '@/lib/apiClient'
import { getToken } from '@/lib/auth-token'

export type AppNotification = components['schemas']['NotificationResponse']
export type NotificationPage = components['schemas']['PageResponseNotificationResponse']
export type NotificationType = NonNullable<AppNotification['type']>

export const PAGE_SIZE = 20

/** GET /notifications (200): the caller's notifications, newest first. Only the caller's own rows are returned. */
export function listNotifications(page: number, size = PAGE_SIZE): Promise<NotificationPage> {
  return apiRequest<NotificationPage>(`/notifications?page=${page}&size=${size}`)
}

/** GET /notifications/unread-count (200): `{ count }` of the caller. */
export function getUnreadCount(): Promise<
  components['schemas']['UnreadNotificationCountResponse']
> {
  return apiRequest<components['schemas']['UnreadNotificationCountResponse']>(
    '/notifications/unread-count',
  )
}

/** PATCH /notifications/{id}/read (204), repeatable. 404 for a missing or foreign id. */
export function markNotificationRead(id: number): Promise<void> {
  return apiRequest<void>(`/notifications/${id}/read`, { method: 'PATCH' })
}

/** PATCH /notifications/read-all (204): only the caller's unread rows. */
export function markAllNotificationsRead(): Promise<void> {
  return apiRequest<void>('/notifications/read-all', { method: 'PATCH' })
}

/** A positive safe integer: the only value accepted as a notification id. */
export function isValidNotificationId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

/** A row the list can show and act on. */
export function isListableNotification(value: unknown): value is AppNotification & { id: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    isValidNotificationId((value as AppNotification).id) &&
    typeof (value as AppNotification).title === 'string'
  )
}

/** A non-negative safe integer: the only value shown as the unread badge. */
export function readUnreadCount(value: unknown): number | null {
  const count = (value as { count?: unknown } | null | undefined)?.count
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null
}

const INVITATION_TYPES: ReadonlySet<string> = new Set([
  'GROUP_INVITED',
  'GROUP_INVITE_ACCEPTED',
  'GROUP_INVITE_DECLINED',
  'GROUP_INVITE_REVOKED',
])

const GROUP_EVENT_TYPES: ReadonlySet<string> = new Set([
  'GROUP_EVENT_INVITED',
  'GROUP_EVENT_RESPONDED',
  'GROUP_EVENT_CANCELLED',
])

/**
 * In-app destination of a notification (the destination page enforces its own authorization).
 * - Group invitation types link to `/groups/invitations/{id}`.
 * - `TASK_ASSIGNED`, `TASK_REOPENED` link to `/groups/inbox`.
 * - `TASK_UPDATED` carries the `TASK_ASSIGNMENT` reference id into `/groups/inbox?assignmentId={id}` so the
 *   assignee inbox resolves it against the caller's authorized Pending/Accepted data (never using the
 *   Leader-only `GET /assignments/{id}` endpoint).
 */
export function notificationLink(
  type: NotificationType | undefined,
  reference?: { referenceType?: string; referenceId?: number },
): string | null {
  if (type && INVITATION_TYPES.has(type)) {
    const id = reference?.referenceId
    return reference?.referenceType === 'GROUP_INVITATION' && isValidNotificationId(id)
      ? `/groups/invitations/${id}`
      : null
  }
  if (type && GROUP_EVENT_TYPES.has(type)) {
    const id = reference?.referenceId
    return (!reference?.referenceType || reference.referenceType === 'GROUP_EVENT') &&
      isValidNotificationId(id)
      ? `/groups/events/${id}`
      : null
  }
  switch (type) {
    case 'TASK_ASSIGNED':
    case 'TASK_REOPENED':
      return '/groups/inbox'
    case 'TASK_UPDATED': {
      const id = reference?.referenceId
      return reference?.referenceType === 'TASK_ASSIGNMENT' && isValidNotificationId(id)
        ? `/groups/inbox?assignmentId=${id}`
        : '/groups/inbox'
    }
    case 'DEADLINE_REMINDER':
    case 'TASK_OVERDUE': {
      const id = reference?.referenceId
      if (!isValidNotificationId(id)) return null
      if (reference?.referenceType === 'TASK') return `/tasks?taskId=${id}`
      if (reference?.referenceType === 'TASK_ASSIGNMENT') return `/groups/inbox?assignmentId=${id}`
      return null
    }
    case 'SCHEDULE_PROPOSAL_READY':
      return '/schedule'
    default:
      return null
  }
}

export const NOTIFICATION_TYPE_LABEL: Record<string, string> = {
  get DEADLINE_REMINDER() {
    return i18n.t('notificationsApi.nhacHanChot')
  },
  get TASK_OVERDUE() {
    return i18n.t('notificationsApi.congViecQuaHan')
  },
  get GROUP_EVENT_INVITED() {
    return i18n.t('notificationsApi.loiMoiSuKienNhom')
  },
  get GROUP_EVENT_RESPONDED() {
    return i18n.t('notificationsApi.phanHoiSuKienNhom')
  },
  get GROUP_EVENT_CANCELLED() {
    return i18n.t('notificationsApi.huySuKienNhom')
  },
}

export const NOTIFICATION_LINK_LABEL: Record<string, string> = {
  get TASK_ASSIGNED() {
    return i18n.t('notificationsApi.moViecDuocGiao')
  },
  get TASK_REOPENED() {
    return i18n.t('notificationsApi.moViecDuocGiao')
  },
  get TASK_UPDATED() {
    return i18n.t('notificationsApi.moHopThuViecDuoc')
  },
  get DEADLINE_REMINDER() {
    return i18n.t('notificationsApi.xemCongViecSapDen')
  },
  get TASK_OVERDUE() {
    return i18n.t('notificationsApi.xemCongViecQuaHan')
  },
  get SCHEDULE_PROPOSAL_READY() {
    return i18n.t('notificationsApi.moLichDeXuat')
  },
  get GROUP_EVENT_INVITED() {
    return i18n.t('notificationsApi.xemSuKienChung')
  },
  get GROUP_EVENT_RESPONDED() {
    return i18n.t('notificationsApi.xemSuKienChung')
  },
  get GROUP_EVENT_CANCELLED() {
    return i18n.t('notificationsApi.xemSuKienChung')
  },
  get GROUP_INVITED() {
    return i18n.t('notificationsApi.xemLoiMoi')
  },
  get GROUP_INVITE_REVOKED() {
    return i18n.t('notificationsApi.xemLoiMoi')
  },
  get GROUP_INVITE_ACCEPTED() {
    return i18n.t('notificationsApi.xemLoiMoiDaDuoc')
  },
  get GROUP_INVITE_DECLINED() {
    return i18n.t('notificationsApi.xemLoiMoiDaBi')
  },
}

/**
 * Returns the `TASK_ASSIGNMENT` reference id when a `TASK_COMPLETED` notification can resolve its destination
 * dynamically via `GET /v1/assignments/{id}`; otherwise null.
 */
export function completedTaskReferenceId(
  item: Pick<AppNotification, 'type' | 'referenceType' | 'referenceId'>,
): number | null {
  if (item.type !== 'TASK_COMPLETED' || item.referenceType !== 'TASK_ASSIGNMENT') return null
  return isValidNotificationId(item.referenceId) ? item.referenceId : null
}

/**
 * Returns the `SCHEDULE_CONFLICT` reference id when a `SCHEDULE_CONFLICT` notification can resolve its
 * detail via `GET /v1/schedules/conflicts/{id}`; otherwise null.
 */
export function scheduleConflictReferenceId(
  item: Pick<AppNotification, 'type' | 'referenceType' | 'referenceId'>,
): number | null {
  if (item.type !== 'SCHEDULE_CONFLICT' || item.referenceType !== 'SCHEDULE_CONFLICT') return null
  return isValidNotificationId(item.referenceId) ? item.referenceId : null
}

export type TaskDestinationResult =
  | { status: 'ok'; groupId: number; taskId: number; url: string }
  | { status: 'stale' }
  | { status: 'error'; kind: 'forbidden' | 'not-found' | 'invalid' | 'other'; error?: unknown }

/**
 * Resolves a `TASK_COMPLETED` notification's destination via `GET /v1/assignments/{id}` for the current LEADER.
 * Drops the result as `stale` if the signed-in account changes while the request is in flight.
 */
export async function resolveCompletedTaskDestination(
  assignmentId: number,
): Promise<TaskDestinationResult> {
  if (!isValidNotificationId(assignmentId)) return { status: 'error', kind: 'invalid' }
  const token = getToken()
  if (!token) return { status: 'stale' }
  try {
    const dest = await getAssignmentDestination(assignmentId)
    if (getToken() !== token) return { status: 'stale' }
    if (!isValidNotificationId(dest?.groupId) || !isValidNotificationId(dest?.taskId)) {
      return { status: 'error', kind: 'invalid' }
    }
    return {
      status: 'ok',
      groupId: dest.groupId,
      taskId: dest.taskId,
      url: `/groups/${dest.groupId}?taskId=${dest.taskId}`,
    }
  } catch (error) {
    if (getToken() !== token) return { status: 'stale' }
    if (error instanceof ApiError) {
      if (error.status === 403 || error.code === 'FORBIDDEN') {
        return { status: 'error', kind: 'forbidden', error }
      }
      if (error.status === 404 || error.code === 'RESOURCE_NOT_FOUND') {
        return { status: 'error', kind: 'not-found', error }
      }
    }
    return { status: 'error', kind: 'other', error }
  }
}

export type ScheduleConflictLookupResult =
  | { status: 'ok'; conflict: ScheduleConflictDetail }
  | { status: 'stale' }
  | { status: 'error'; kind: 'forbidden' | 'not-found' | 'invalid' | 'other'; error?: unknown }

/**
 * Resolves a `SCHEDULE_CONFLICT` notification reference via `GET /v1/schedules/conflicts/{id}`.
 * Drops the result as `stale` if the signed-in account changes while the request is in flight.
 */
export async function resolveScheduleConflict(
  conflictId: number,
): Promise<ScheduleConflictLookupResult> {
  if (!isValidNotificationId(conflictId)) return { status: 'error', kind: 'invalid' }
  const token = getToken()
  if (!token) return { status: 'stale' }
  try {
    const conflict = await scheduleApi.getScheduleConflict(conflictId)
    if (getToken() !== token) return { status: 'stale' }
    return { status: 'ok', conflict }
  } catch (error) {
    if (getToken() !== token) return { status: 'stale' }
    if (error instanceof ApiError) {
      if (error.status === 403 || error.code === 'FORBIDDEN') {
        return { status: 'error', kind: 'forbidden', error }
      }
      if (error.status === 404 || error.code === 'RESOURCE_NOT_FOUND') {
        return { status: 'error', kind: 'not-found', error }
      }
    }
    return { status: 'error', kind: 'other', error }
  }
}
