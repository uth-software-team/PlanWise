import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

export type GroupAvailability = components['schemas']['GroupAvailabilityResponse']
export type MemberBusy = components['schemas']['MemberBusy']
export type BusyInterval = components['schemas']['BusyInterval']
export type CommonTimesRequest = components['schemas']['CommonTimesRequest']
export type CommonTimesResponse = components['schemas']['CommonTimesResponse']
export type DailyWindow = components['schemas']['DailyWindow']
export type ExactResult = components['schemas']['ExactResult']
export type Occurrence = components['schemas']['Occurrence']
export type AlternativeCluster = components['schemas']['AlternativeCluster']
export type ClusterTime = components['schemas']['ClusterTime']
export type ParticipantStatus = components['schemas']['ParticipantStatus']
export type MemberAvailabilityStatus = NonNullable<ParticipantStatus['status']>
export type ExactTimeStatus = NonNullable<ExactResult['timeStatus']>

/**
 * GET /groups/{id}/availability?start&end (200): BUSY intervals of every member in the half-open window [start, end),
 * clipped, sorted and merged by the backend. Only `userId` and `startAt`/`endAt` are returned: no titles, notes or
 * task ids (privacy). Any member may call it (403 otherwise); 400 INVALID_TIME_RANGE when start >= end or the window
 * exceeds 366 days.
 */
export function getGroupAvailability(
  groupId: number,
  start: string,
  end: string,
): Promise<GroupAvailability> {
  const query = new URLSearchParams({ start, end })
  return apiRequest<GroupAvailability>(`/groups/${groupId}/availability?${query.toString()}`)
}

/**
 * POST /groups/{id}/availability/common-times (200): read-only common-time lookup for selected ACTIVE members.
 * startDate and endDate (inclusive YYYY-MM-DD) are read in the caller's account timezone (at most 30 calendar days).
 */
export function findCommonTimes(
  groupId: number,
  body: CommonTimesRequest,
): Promise<CommonTimesResponse> {
  return apiRequest<CommonTimesResponse>(`/groups/${groupId}/availability/common-times`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}
