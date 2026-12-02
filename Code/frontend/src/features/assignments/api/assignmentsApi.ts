import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

export type Assignment = components['schemas']['AssignmentResponse']
export type AssignmentDestination = components['schemas']['AssignmentDestinationResponse']
export type AssignmentTaskSummary = components['schemas']['AssignmentTaskSummary']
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
 * GET /assignments/{id} (200): resolves `{ groupId, taskId }` for the current LEADER of the task's group.
 * 403 if not the current LEADER, 404 if the assignment or group does not exist.
 */
export function getAssignmentDestination(assignmentId: number): Promise<AssignmentDestination> {
  return apiRequest<AssignmentDestination>(`/assignments/${assignmentId}`)
}

/**
 * POST /assignments (201) with a new group task or an existing `taskId`. LEADER only (403). 400 INVALID_INPUT when
 * the assignee is not an ACTIVE member with an active account. Every call may create a new assignment/task, so it
 * must never be repeated blindly.
 */
export function createGroupTaskAssignment(body: AssignmentCreateRequest): Promise<Assignment> {
  return apiRequest<Assignment>('/assignments', { method: 'POST', body: JSON.stringify(body) })
}

/** POST /assignments (201) to reassign an existing `taskId` to `assigneeUserId`, optionally with `remainingMinutes`. */
export function reassignGroupTask(
  assigneeUserId: number,
  taskId: number,
  remainingMinutes?: number,
): Promise<Assignment> {
  const body: AssignmentCreateRequest = {
    assigneeUserId,
    taskId,
    ...(remainingMinutes === undefined ? {} : { remainingMinutes }),
  }
  return createGroupTaskAssignment(body)
}

/**
 * POST /assignments/{id}/revoke (200) with `{ reason }`: LEADER only (403).
 * 400 missing/blank reason, 404 missing assignment or group, 409 not PENDING/ACCEPTED.
 */
export function revokeAssignment(assignmentId: number, reason: string): Promise<Assignment> {
  const body: components['schemas']['AssignmentReasonRequest'] = { reason }
  return apiRequest<Assignment>(`/assignments/${assignmentId}/revoke`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/**
 * POST /assignments/{id}/reopen (200) with `{ reason, version }` (task version): LEADER only (403).
 * 400 invalid body, 404 missing assignment/group, 409 STALE_VERSION or DATA_CONFLICT.
 */
export function reopenAssignmentTask(
  assignmentId: number,
  reason: string,
  version: number,
): Promise<Assignment> {
  const body: components['schemas']['AssignmentReopenRequest'] = { reason, version }
  return apiRequest<Assignment>(`/assignments/${assignmentId}/reopen`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/**
 * POST /assignments/tasks/{taskId}/cancel (200) with `{ reason, version }` (task version): LEADER only (403).
 * 400 invalid body, 404 missing task/group, 409 STALE_VERSION or DATA_CONFLICT.
 */
export function cancelAssignedTask(
  taskId: number,
  reason: string,
  version: number,
): Promise<AssignmentTaskSummary> {
  const body: components['schemas']['AssignmentReopenRequest'] = { reason, version }
  return apiRequest<AssignmentTaskSummary>(`/assignments/tasks/${taskId}/cancel`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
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

/**
 * GET /assignments?status=ACCEPTED (200): the tasks the signed-in user has accepted (FE-3). Like the inbox, the
 * backend scopes the list to the caller. Each item carries `task.taskVersion`, needed to change the task status.
 */
export function listAcceptedAssignments(): Promise<Assignment[]> {
  return apiRequest<Assignment[]>('/assignments?status=ACCEPTED')
}

export type AssigneeTaskStatus = components['schemas']['AssignmentTaskStatusRequest']['status']

/** Statuses the assignee may set (D17). CANCELLED belongs to the LEADER and is never offered. */
export const ASSIGNEE_TASK_STATUSES: readonly AssigneeTaskStatus[] = [
  'TODO',
  'IN_PROGRESS',
  'COMPLETED',
]

export function isAssigneeTaskStatus(value: unknown): value is AssigneeTaskStatus {
  return (ASSIGNEE_TASK_STATUSES as readonly unknown[]).includes(value)
}

/** A non-negative safe integer: the only value sent back as the task version. */
export function isValidTaskVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/**
 * PATCH /assignments/{id}/task-status (200) with `{ status, version }` (AS-03). `id` is the assignment id and
 * `version` the task's `taskVersion`. 400 invalid body, 403 not the assignee or no longer a member, 404 missing
 * assignment or deleted task, 409 DATA_CONFLICT (not ACCEPTED or task CANCELLED), 409 STALE_VERSION.
 */
export function changeAssignedTaskStatus(
  assignmentId: number,
  status: AssigneeTaskStatus,
  version: number,
): Promise<Assignment> {
  const body: components['schemas']['AssignmentTaskStatusRequest'] = { status, version }
  return apiRequest<Assignment>(`/assignments/${assignmentId}/task-status`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

/** The trimmed reason, or null when it is blank (nothing may be sent then). */
export function normalizeReason(raw: string): string | null {
  if (typeof raw !== 'string') return null
  const reason = raw.trim()
  return reason === '' ? null : reason
}

/** The trimmed decline reason, or null when it is blank (nothing may be sent then). */
export const normalizeDeclineReason = normalizeReason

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

/** Only ACCEPTED assignments whose task is COMPLETED (with a valid taskVersion) can be reopened. */
export function canReopen(assignment: Assignment): boolean {
  return (
    isValidAssignmentId(assignment.id) &&
    assignment.assignmentStatus === 'ACCEPTED' &&
    assignment.task?.taskStatus === 'COMPLETED' &&
    isValidTaskVersion(assignment.task?.taskVersion)
  )
}

/** Task-level cancel is available for non-completed, non-cancelled tasks with a valid taskId and taskVersion. */
export function canCancelTask(assignment: Assignment): boolean {
  const status = assignment.task?.taskStatus
  return (
    isValidAssignmentId(assignment.task?.taskId) &&
    isValidTaskVersion(assignment.task?.taskVersion) &&
    (status === 'TODO' || status === 'IN_PROGRESS')
  )
}

/**
 * Reassign is available when the task is still open (TODO/IN_PROGRESS) and has no active (PENDING/ACCEPTED)
 * assignment in the group. Only offered on the first matching row for that `taskId` to avoid duplicate buttons.
 */
export function canReassignTask(
  assignment: Assignment,
  allAssignments: readonly Assignment[],
): boolean {
  const taskId = assignment.task?.taskId
  const status = assignment.task?.taskStatus
  if (!isValidAssignmentId(taskId) || (status !== 'TODO' && status !== 'IN_PROGRESS')) return false
  const hasActive = allAssignments.some(
    (item) =>
      item.task?.taskId === taskId &&
      (item.assignmentStatus === 'PENDING' || item.assignmentStatus === 'ACCEPTED'),
  )
  if (hasActive) return false
  return allAssignments.find((item) => item.task?.taskId === taskId)?.id === assignment.id
}

/** Validates optional `remainingMinutes` (positive 32-bit integer) when shown/required. */
export function parseRemainingMinutes(
  raw: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim()
  const value = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_INT32) {
    return { ok: false, error: 'Nhập thời lượng còn lại là số nguyên dương (phút).' }
  }
  return { ok: true, value }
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
