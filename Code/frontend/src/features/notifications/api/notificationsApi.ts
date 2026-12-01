import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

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

/**
 * In-app destination of a notification (the destination page enforces its own authorization). The four group
 * invitation types link to the shared detail route by invitation id (`referenceType` GROUP_INVITATION); the page
 * resolves the viewer (recipient or current LEADER) and shows "unavailable" to anyone else.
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
  switch (type) {
    case 'TASK_ASSIGNED':
      return '/groups/inbox'
    case 'SCHEDULE_PROPOSAL_READY':
      return '/schedule'
    default:
      return null
  }
}

export const NOTIFICATION_LINK_LABEL: Record<string, string> = {
  TASK_ASSIGNED: 'Mở việc được giao',
  SCHEDULE_PROPOSAL_READY: 'Mở lịch đề xuất',
  GROUP_INVITED: 'Xem lời mời',
  GROUP_INVITE_REVOKED: 'Xem lời mời',
  GROUP_INVITE_ACCEPTED: 'Xem lời mời đã được chấp nhận',
  GROUP_INVITE_DECLINED: 'Xem lời mời đã bị từ chối',
}
