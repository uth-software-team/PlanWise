import { isValidAssignmentId, type Assignment } from './api/assignmentsApi'

export type ListStatus = 'idle' | 'loading' | 'ready' | 'error'

export type DeepLinkResolution =
  | { status: 'wait' }
  | { status: 'found-pending'; item: Assignment & { id: number } }
  | { status: 'found-accepted'; item: Assignment & { id: number } }
  | { status: 'unavailable'; reason: 'missing-or-foreign' | 'load-error' }

export type DeepLinkOutcome =
  | { action: 'wait' }
  | { action: 'open-pending'; assignmentId: number; clearParam: true; notice: null }
  | { action: 'open-accepted'; assignmentId: number; clearParam: true; notice: null }
  | { action: 'retry-on-reload'; clearParam: false; notice: string }
  | { action: 'unavailable'; clearParam: true; notice: string }

export const DEEP_LINK_LOAD_ERROR_NOTICE =
  'Không thể tải danh sách để mở công việc từ thông báo. Bạn có thể bấm "Tải lại".'
export const DEEP_LINK_UNAVAILABLE_NOTICE =
  'Công việc được giao từ thông báo này không còn khả dụng hoặc không thuộc tài khoản hiện tại.'

/** Parses `?assignmentId=` into a positive safe integer, or returns null when absent/invalid. */
export function parseAssignmentReferenceParam(raw: string | null | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return isValidAssignmentId(id) ? id : null
}

/**
 * Matches a `TASK_UPDATED` assignment reference ID against the signed-in assignee's authorized
 * Pending and Accepted assignment lists. Never infers or falls back to Leader-only lookups.
 */
export function resolveAssignmentDeepLink(
  assignmentId: number,
  pending: { status: ListStatus; items: readonly Assignment[] },
  accepted: { status: ListStatus; items: readonly Assignment[] },
): DeepLinkResolution {
  if (!isValidAssignmentId(assignmentId)) {
    return { status: 'unavailable', reason: 'missing-or-foreign' }
  }

  if (pending.status === 'ready') {
    const found = pending.items.find((item) => item.id === assignmentId)
    if (found && isValidAssignmentId(found.id)) {
      return { status: 'found-pending', item: found as Assignment & { id: number } }
    }
  }

  if (accepted.status === 'ready') {
    const found = accepted.items.find((item) => item.id === assignmentId)
    if (found && isValidAssignmentId(found.id)) {
      return { status: 'found-accepted', item: found as Assignment & { id: number } }
    }
  }

  const pendingDone = pending.status === 'ready' || pending.status === 'error'
  const acceptedDone = accepted.status === 'ready' || accepted.status === 'error'
  if (!pendingDone || !acceptedDone) {
    return { status: 'wait' }
  }

  if (pending.status === 'error' || accepted.status === 'error') {
    return { status: 'unavailable', reason: 'load-error' }
  }

  return { status: 'unavailable', reason: 'missing-or-foreign' }
}

/**
 * Evaluates what the inbox page should do for a `?assignmentId=` deep link:
 * retains the query parameter on transient load errors so Reload can retry, and clears it
 * only once the task detail opens or authorized lists confirm it is unavailable.
 */
export function evaluateAssignmentDeepLink(
  assignmentId: number,
  pending: { status: ListStatus; items: readonly Assignment[] },
  accepted: { status: ListStatus; items: readonly Assignment[] },
): DeepLinkOutcome {
  const resolution = resolveAssignmentDeepLink(assignmentId, pending, accepted)
  if (resolution.status === 'wait') {
    return { action: 'wait' }
  }
  if (resolution.status === 'found-pending') {
    return {
      action: 'open-pending',
      assignmentId: resolution.item.id,
      clearParam: true,
      notice: null,
    }
  }
  if (resolution.status === 'found-accepted') {
    return {
      action: 'open-accepted',
      assignmentId: resolution.item.id,
      clearParam: true,
      notice: null,
    }
  }
  if (resolution.reason === 'load-error') {
    return {
      action: 'retry-on-reload',
      clearParam: false,
      notice: DEEP_LINK_LOAD_ERROR_NOTICE,
    }
  }
  return {
    action: 'unavailable',
    clearParam: true,
    notice: DEEP_LINK_UNAVAILABLE_NOTICE,
  }
}
