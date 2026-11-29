import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

export type Assignment = components['schemas']['AssignmentResponse']
export type NewGroupTask = components['schemas']['NewGroupTask']
export type AssignmentCreateRequest = components['schemas']['AssignmentCreateRequest']
export type AssignmentStatus = NonNullable<Assignment['assignmentStatus']>
export type TaskPriority = NonNullable<NewGroupTask['priority']>
export type TaskCategory = NonNullable<NewGroupTask['category']>
type Member = components['schemas']['MemberResponse']

/** GET /assignments?groupId= (200): the group's assignments. LEADER only: 403 otherwise, 404 for a missing group. */
export function listGroupAssignments(groupId: number): Promise<Assignment[]> {
  return apiRequest<Assignment[]>(`/assignments?groupId=${groupId}`)
}

/**
 * POST /assignments (201) with a new group task. LEADER only (403). 400 INVALID_INPUT when the assignee is not an
 * ACTIVE member with an active account. Every call may create a new task, so it must never be repeated blindly.
 */
export function createGroupTaskAssignment(body: AssignmentCreateRequest): Promise<Assignment> {
  return apiRequest<Assignment>('/assignments', { method: 'POST', body: JSON.stringify(body) })
}

/** POST /assignments/{id}/revoke (200): LEADER only (403). 404 missing assignment or group, 409 not PENDING/ACCEPTED. */
export function revokeAssignment(assignmentId: number): Promise<Assignment> {
  return apiRequest<Assignment>(`/assignments/${assignmentId}/revoke`, { method: 'POST' })
}

/**
 * GET /assignments?status=PENDING (200): the caller's inbox. Without `groupId` the backend returns only the
 * assignments of the signed-in assignee, so nothing is filtered by user here.
 */
export function listPendingAssignments(): Promise<Assignment[]> {
  return apiRequest<Assignment[]>('/assignments?status=PENDING')
}

/** POST /assignments/{id}/accept (200). `id` is the assignment id, never the task id. 409 = no longer PENDING. */
export function acceptAssignment(assignmentId: number): Promise<Assignment> {
  return apiRequest<Assignment>(`/assignments/${assignmentId}/accept`, { method: 'POST' })
}

/** POST /assignments/{id}/decline (200) with `{ reason }`. The reason must be non-blank (see `normalizeDeclineReason`). */
export function declineAssignment(assignmentId: number, reason: string): Promise<Assignment> {
  const body: components['schemas']['DeclineRequest'] = { reason }
  return apiRequest<Assignment>(`/assignments/${assignmentId}/decline`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** The trimmed decline reason, or null when it is blank (nothing may be sent then). */
export function normalizeDeclineReason(raw: string): string | null {
  const reason = raw.trim()
  return reason === '' ? null : reason
}

/** A positive safe integer: the only value accepted as an assignment id. */
export function isValidAssignmentId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

/** True only for a response object that carries a valid assignment id (create is confirmed by this, nothing else). */
export function isConfirmedAssignment(value: unknown): value is Assignment & { id: number } {
  return (
    typeof value === 'object' && value !== null && isValidAssignmentId((value as Assignment).id)
  )
}

/** Only PENDING and ACCEPTED assignments can be revoked. */
export function canRevoke(assignment: Assignment): boolean {
  return (
    isValidAssignmentId(assignment.id) &&
    (assignment.assignmentStatus === 'PENDING' || assignment.assignmentStatus === 'ACCEPTED')
  )
}

/** ACTIVE members, the LEADER included (self-assignment is allowed; the backend also checks the account). */
export function assignableMembers(members: readonly Member[] | undefined): Member[] {
  return (members ?? []).filter(
    (member) => member.status === 'ACTIVE' && isValidAssignmentId(member.userId),
  )
}

// ---------- vocabulary (Vietnamese UI text) ----------

export const PRIORITIES: readonly TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']
export const CATEGORIES: readonly TaskCategory[] = ['STUDY', 'WORK', 'PERSONAL', 'PROJECT', 'OTHER']

export const PRIORITY_LABEL: Record<string, string> = {
  LOW: 'Thấp',
  MEDIUM: 'Trung bình',
  HIGH: 'Cao',
  URGENT: 'Khẩn cấp',
}
export const CATEGORY_LABEL: Record<string, string> = {
  STUDY: 'Học tập',
  WORK: 'Công việc',
  PERSONAL: 'Cá nhân',
  PROJECT: 'Dự án',
  OTHER: 'Khác',
}
/** Assignment status (PENDING / ACCEPTED / DECLINED / REVOKED), separate from the task status. */
export const ASSIGNMENT_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Chờ phản hồi',
  ACCEPTED: 'Đã nhận',
  DECLINED: 'Đã từ chối',
  REVOKED: 'Đã thu hồi',
}
export const TASK_STATUS_LABEL: Record<string, string> = {
  TODO: 'Cần làm',
  IN_PROGRESS: 'Đang thực hiện',
  COMPLETED: 'Hoàn thành',
  CANCELLED: 'Đã hủy',
}

export function labelOf(labels: Record<string, string>, value: string | undefined): string {
  return labels[value ?? ''] ?? value ?? '—'
}

// ---------- create form validation ----------

const MAX_TITLE_LENGTH = 255
const MAX_INT32 = 2_147_483_647

export type NewTaskForm = {
  title: string
  priority: string
  category: string
  /** Raw text of the duration input (minutes). */
  duration: string
  /** Raw `datetime-local` value ("YYYY-MM-DDTHH:mm", local time) or empty. */
  deadline: string
}

export type NewTaskErrors = Partial<Record<keyof NewTaskForm, string>>

/**
 * Validates the form and builds the `newTask` payload with the loaded group id. A valid deadline is sent as an ISO
 * timestamp; an empty one is left out. Nothing is sent when any field is invalid.
 */
export function buildNewTask(
  form: NewTaskForm,
  groupId: number,
): { ok: true; task: NewGroupTask } | { ok: false; errors: NewTaskErrors } {
  const errors: NewTaskErrors = {}
  const title = form.title.trim()
  if (!title) errors.title = 'Nhập tiêu đề công việc.'
  else if (title.length > MAX_TITLE_LENGTH) {
    errors.title = `Tiêu đề tối đa ${MAX_TITLE_LENGTH} ký tự.`
  }
  if (!(PRIORITIES as readonly string[]).includes(form.priority)) {
    errors.priority = 'Chọn mức ưu tiên.'
  }
  if (!(CATEGORIES as readonly string[]).includes(form.category)) {
    errors.category = 'Chọn loại công việc.'
  }
  const durationText = form.duration.trim()
  const duration = /^\d+$/.test(durationText) ? Number(durationText) : NaN
  if (!Number.isSafeInteger(duration) || duration < 1 || duration > MAX_INT32) {
    errors.duration = 'Nhập thời lượng là số nguyên dương (phút).'
  }
  let deadline: string | undefined
  if (form.deadline.trim()) {
    const parsed = new Date(form.deadline)
    if (Number.isNaN(parsed.getTime())) errors.deadline = 'Hạn chót không hợp lệ.'
    else deadline = parsed.toISOString()
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    task: {
      title,
      priority: form.priority as TaskPriority,
      category: form.category as TaskCategory,
      estimatedDurationMinutes: Number(durationText),
      groupId,
      ...(deadline === undefined ? {} : { deadline }),
    },
  }
}
