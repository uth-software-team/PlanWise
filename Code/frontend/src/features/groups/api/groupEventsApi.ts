import i18n from 'i18next'
import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

export type GroupEventCreateRequest = components['schemas']['GroupEventCreateRequest']
export type GroupEventDetail = components['schemas']['GroupEventDetailResponse']
export type GroupEventManageItem = components['schemas']['GroupEventManageItem']
export type GroupEventInboxItem = components['schemas']['GroupEventInboxItem']
export type GroupEventInviteeItem = components['schemas']['InviteeItem']
export type GroupEventRespondRequest = components['schemas']['GroupEventRespondRequest']
export type ExpectedParticipant = components['schemas']['ExpectedParticipant']
export type PageGroupEventManageItem = components['schemas']['PageResponseGroupEventManageItem']
export type PageGroupEventInboxItem = components['schemas']['PageResponseGroupEventInboxItem']

export type GroupEventStatus = NonNullable<GroupEventDetail['status']>
export type GroupEventResponseStatus = NonNullable<GroupEventDetail['myResponse']>

export const GROUP_EVENTS_PAGE_SIZE = 20

/** POST /v1/groups/{groupId}/events (201 created, 200 idempotent replay). */
export function createGroupEvent(
  groupId: number,
  body: GroupEventCreateRequest,
): Promise<GroupEventDetail> {
  return apiRequest<GroupEventDetail>(`/groups/${groupId}/events`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** GET /v1/groups/{groupId}/events?page=&size= (current LEADER only). */
export function listGroupEventsForGroup(
  groupId: number,
  page = 0,
  size = GROUP_EVENTS_PAGE_SIZE,
): Promise<PageGroupEventManageItem> {
  return apiRequest<PageGroupEventManageItem>(`/groups/${groupId}/events?page=${page}&size=${size}`)
}

/** GET /v1/group-events?page=&size=[&groupId=] (caller's own non-withdrawn invitations). */
export function listMyGroupEventInvitations(
  page = 0,
  size = GROUP_EVENTS_PAGE_SIZE,
  groupId?: number,
): Promise<PageGroupEventInboxItem> {
  const params = new URLSearchParams({ page: String(page), size: String(size) })
  if (groupId !== undefined) {
    params.set('groupId', String(groupId))
  }
  return apiRequest<PageGroupEventInboxItem>(`/group-events?${params.toString()}`)
}

/** GET /v1/group-events/{eventId} (current LEADER, original organizer, or active invitee). */
export function getGroupEventDetail(eventId: number): Promise<GroupEventDetail> {
  return apiRequest<GroupEventDetail>(`/group-events/${eventId}`)
}

/** POST /v1/group-events/{eventId}/respond ({ decision: 'ACCEPT' | 'DECLINE' }). */
export function respondToGroupEvent(
  eventId: number,
  decision: GroupEventRespondRequest['decision'],
): Promise<GroupEventDetail> {
  return apiRequest<GroupEventDetail>(`/group-events/${eventId}/respond`, {
    method: 'POST',
    body: JSON.stringify({ decision }),
  })
}

/** POST /v1/group-events/{eventId}/cancel (current LEADER only). */
export function cancelGroupEvent(eventId: number): Promise<GroupEventDetail> {
  return apiRequest<GroupEventDetail>(`/group-events/${eventId}/cancel`, {
    method: 'POST',
  })
}

/** Extracts `reason` from a 409 DATA_CONFLICT ApiError payload (`AVAILABILITY_CHANGED`, `PARTIAL_NOT_CONFIRMED`, `IDEMPOTENCY_KEY_REUSED`, `BUSY_CONFLICT`). */
export function conflictReasonOf(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined
  const reason = (data as { reason?: unknown }).reason
  return typeof reason === 'string' ? reason : undefined
}

/** Validates an optional HTTP(S) URL for a group event. */
export function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** Generates a client-side UUID v4 idempotency key for event creation. */
export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `pw-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export const EVENT_STATUS_LABEL: Record<GroupEventStatus, string> = {
  get SCHEDULED() {
    return i18n.t('groupEventsApi.daLenLich')
  },
  get CANCELLED() {
    return i18n.t('groupEventsApi.daHuy')
  },
}

export const INVITEE_RESPONSE_LABEL: Record<GroupEventResponseStatus, string> = {
  get PENDING() {
    return i18n.t('groupEventsApi.choPhanHoi')
  },
  get ACCEPTED() {
    return i18n.t('groupEventsApi.daThamGia')
  },
  get DECLINED() {
    return i18n.t('groupEventsApi.daTuChoi')
  },
  get WITHDRAWN() {
    return i18n.t('groupEventsApi.daRoiNhom')
  },
}
