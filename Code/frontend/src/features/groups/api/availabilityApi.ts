import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

export type GroupAvailability = components['schemas']['GroupAvailabilityResponse']
export type MemberBusy = components['schemas']['MemberBusy']
export type BusyInterval = components['schemas']['BusyInterval']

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
