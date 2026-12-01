import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

export type GroupInvitation = components['schemas']['GroupInvitationResponse']
export type InvitationPage = components['schemas']['PageResponseGroupInvitationResponse']
export type InvitationStatus = NonNullable<GroupInvitation['status']>

/** The only page size the lists request (backend maximum is 100). */
export const INVITATION_PAGE_SIZE = 20

/** A positive safe integer: the only value accepted as an invitation or group id. */
export function isValidId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

/** Parses a route param; anything but a positive integer is "not found" without a request. */
export function parseId(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return isValidId(id) ? id : null
}

/** A row the UI can show and act on. */
export function isListableInvitation(value: unknown): value is GroupInvitation & { id: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    isValidId((value as GroupInvitation).id) &&
    typeof (value as GroupInvitation).status === 'string'
  )
}

/**
 * POST /groups/{groupId}/invitations (201): LEADER only (403). Saves a PENDING invitation; membership is unchanged.
 * 400 invalid email, 404 no active account with this email (or missing group), 409 self-invite, already an ACTIVE
 * member, or a PENDING invitation for this person already exists.
 */
export function inviteToGroup(groupId: number, email: string): Promise<GroupInvitation> {
  return apiRequest<GroupInvitation>(`/groups/${groupId}/invitations`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  })
}

/** GET /groups/{groupId}/invitations (200): LEADER only (403), newest first; status defaults to PENDING. */
export function listGroupInvitations(
  groupId: number,
  status: InvitationStatus = 'PENDING',
  page = 0,
  size = INVITATION_PAGE_SIZE,
): Promise<InvitationPage> {
  return apiRequest<InvitationPage>(
    `/groups/${groupId}/invitations?status=${status}&page=${page}&size=${size}`,
  )
}

/** POST /groups/{groupId}/invitations/{invitationId}/revoke (200): LEADER only. 404, 409 when not PENDING. */
export function revokeInvitation(groupId: number, invitationId: number): Promise<GroupInvitation> {
  return apiRequest<GroupInvitation>(`/groups/${groupId}/invitations/${invitationId}/revoke`, {
    method: 'POST',
  })
}

/** GET /group-invitations (200): the caller's own invitations, newest first; status defaults to PENDING. */
export function listMyInvitations(
  status: InvitationStatus = 'PENDING',
  page = 0,
  size = INVITATION_PAGE_SIZE,
): Promise<InvitationPage> {
  return apiRequest<InvitationPage>(`/group-invitations?status=${status}&page=${page}&size=${size}`)
}

/**
 * GET /group-invitations/{id} (200): the recipient (minimal view) or the current LEADER of the invitation's group
 * (management view, `viewerRole` = LEADER). Everyone else, a former LEADER included, gets 404.
 */
export function getInvitation(invitationId: number): Promise<GroupInvitation> {
  return apiRequest<GroupInvitation>(`/group-invitations/${invitationId}`)
}

/** POST /group-invitations/{id}/accept (200): recipient only (404 otherwise); 409 when not PENDING. */
export function acceptInvitation(invitationId: number): Promise<GroupInvitation> {
  return apiRequest<GroupInvitation>(`/group-invitations/${invitationId}/accept`, {
    method: 'POST',
  })
}

/** POST /group-invitations/{id}/decline (200): recipient only (404 otherwise); 409 when not PENDING. */
export function declineInvitation(invitationId: number): Promise<GroupInvitation> {
  return apiRequest<GroupInvitation>(`/group-invitations/${invitationId}/decline`, {
    method: 'POST',
  })
}
