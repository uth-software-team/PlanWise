import i18n from 'i18next'
import type { components } from '@/api/schema'
import {
  codePointCount,
  GROUP_TASK_DESCRIPTION_MAX,
  GROUP_TASK_TITLE_MAX,
  MAX_INT32,
  normalizeCategorySelection,
  normalizeDescriptionText,
  normalizeReferenceLinks,
  type LinkDraft,
  type LinkRowError,
} from '@/features/groups/groupTaskContent'
import type { PageResponse } from '@/features/tasks/types'
import { apiRequest } from '@/lib/apiClient'

export type Assignment = components['schemas']['AssignmentResponse']
export type AssignmentDestination = components['schemas']['AssignmentDestinationResponse']
export type AssignmentTaskSummary = components['schemas']['AssignmentTaskSummary']
export type AssignmentHistoryItem = components['schemas']['AssignmentHistoryItemResponse']
export type AssignmentHistoryPage =
  components['schemas']['PageResponseAssignmentHistoryItemResponse']
export type NewGroupTask = components['schemas']['NewGroupTask']
export type AssignmentCreateRequest = components['schemas']['AssignmentCreateRequest']
export type AssignmentAcceptRequest = components['schemas']['AssignmentAcceptRequest']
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
 * POST /assignments/tasks/{taskId}/reopen (200) with `{ reason, version }` (task version), audit TGE-04: LEADER only
 * (403); a COMPLETED task with no eligible assignment in effect goes back to TODO, unassigned. 400 invalid body,
 * 404 missing task/group, 409 STALE_VERSION or DATA_CONFLICT (not COMPLETED, or an assignment is still in effect).
 */
export function reopenGroupTask(
  taskId: number,
  reason: string,
  version: number,
): Promise<AssignmentTaskSummary> {
  const body: components['schemas']['AssignmentReopenRequest'] = { reason, version }
  return apiRequest<AssignmentTaskSummary>(`/assignments/tasks/${taskId}/reopen`, {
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

/**
 * POST /assignments/{id}/accept (200) with `{ taskVersion }` (WP-5). `id` is the assignment id, never the task id.
 * 409 STALE_VERSION = task content changed since the assignee viewed it; 409 DATA_CONFLICT = no longer PENDING.
 */
export function acceptAssignment(assignmentId: number, taskVersion: number): Promise<Assignment> {
  const body: AssignmentAcceptRequest = { taskVersion }
  return apiRequest<Assignment>(`/assignments/${assignmentId}/accept`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** POST /assignments/{id}/decline (200) with `{ reason }`. The reason must be non-blank (see `normalizeDeclineReason`). */
export function declineAssignment(assignmentId: number, reason: string): Promise<Assignment> {
  const body: components['schemas']['DeclineRequest'] = { reason }
  return apiRequest<Assignment>(`/assignments/${assignmentId}/decline`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** GET /assignments?status=ACCEPTED (200) */
export function listAcceptedAssignments(): Promise<Assignment[]> {
  return apiRequest<Assignment[]>('/assignments?status=ACCEPTED')
}

export const HISTORY_PAGE_SIZE = 20

/** GET /assignments/history (200): caller's own assignment history, newest first. Former members may still read. */
export function listMyAssignmentHistory(
  page = 0,
  size = HISTORY_PAGE_SIZE,
): Promise<AssignmentHistoryPage> {
  return apiRequest<AssignmentHistoryPage>(`/assignments/history?page=${page}&size=${size}`)
}

/** GET /groups/{groupId}/assignment-history (200): LEADER only (403 otherwise, 404 for missing group). */
export function listGroupAssignmentHistory(
  groupId: number,
  page = 0,
  size = HISTORY_PAGE_SIZE,
): Promise<AssignmentHistoryPage> {
  return apiRequest<AssignmentHistoryPage>(
    `/groups/${groupId}/assignment-history?page=${page}&size=${size}`,
  )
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
 * Audit TGE-04: a COMPLETED task with no PENDING/ACCEPTED assignment in the group (e.g. the assignee left after
 * completing it) is reopened by task. Only offered on the first matching row for that `taskId`, like reassign.
 */
export function canReopenTask(
  assignment: Assignment,
  allAssignments: readonly Assignment[],
): boolean {
  const taskId = assignment.task?.taskId
  if (
    !isValidAssignmentId(taskId) ||
    assignment.task?.taskStatus !== 'COMPLETED' ||
    !isValidTaskVersion(assignment.task?.taskVersion)
  ) {
    return false
  }
  const hasActive = allAssignments.some(
    (item) =>
      item.task?.taskId === taskId &&
      (item.assignmentStatus === 'PENDING' || item.assignmentStatus === 'ACCEPTED'),
  )
  if (hasActive) return false
  return allAssignments.find((item) => item.task?.taskId === taskId)?.id === assignment.id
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

/** Validates `remainingMinutes` (positive 32-bit integer, optionally within `[min, max]`) when required. */
export function parseRemainingMinutes(
  raw: string,
  bounds?: { min?: number; max?: number },
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim()
  const value = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN
  const min = bounds?.min ?? 1
  const max = bounds?.max ?? MAX_INT32
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_INT32) {
    return { ok: false, error: i18n.t('assignmentsApi.nhapThoiLuongConLai') }
  }
  if (value < min || value > max) {
    return {
      ok: false,
      error: i18n.t('assignmentsApi.thoiLuongConLaiPhai', { min, max }),
    }
  }
  return { ok: true, value }
}

/** ACTIVE members, the LEADER included (self-assignment is allowed; the backend also checks the account). */
export function assignableMembers(members: readonly Member[] | undefined): Member[] {
  return (members ?? []).filter(
    (member) => member.status === 'ACTIVE' && isValidAssignmentId(member.userId),
  )
}

/**
 * Loads all eligible ACTIVE members from either an array or a paginated fetcher (reading every page beyond the first).
 * Deduplicates by `userId` while preserving order.
 */
export async function loadAllAssignableMembers(
  source: readonly Member[] | ((page: number) => Promise<PageResponse<Member>>),
): Promise<Member[]> {
  if (typeof source !== 'function') {
    return assignableMembers(source)
  }
  const seen = new Set<number>()
  const collected: Member[] = []
  let pageIndex = 0
  // Guard against a broken pagination response looping forever.
  for (let guard = 0; guard < 100; guard += 1) {
    const page = await source(pageIndex)
    for (const member of assignableMembers(page.content)) {
      const uid = member.userId as number
      if (!seen.has(uid)) {
        seen.add(uid)
        collected.push(member)
      }
    }
    const lastPage = page.last || page.page + 1 >= page.totalPages
    if (lastPage) break
    pageIndex += 1
  }
  return collected
}

/** Case-insensitive search by display name or partial email across eligible members. */
export function filterAssignableMembers(members: readonly Member[], query: string): Member[] {
  const needle = query.trim().toLowerCase()
  const eligible = assignableMembers(members)
  if (!needle) return eligible
  return eligible.filter((member) => {
    const name = (member.fullName ?? '').toLowerCase()
    const email = (member.email ?? '').toLowerCase()
    return name.includes(needle) || email.includes(needle)
  })
}

// ---------- vocabulary (Vietnamese UI text) ----------

export const PRIORITIES: readonly TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']
export const CATEGORIES: readonly TaskCategory[] = ['STUDY', 'WORK', 'PERSONAL', 'PROJECT', 'OTHER']

export const PRIORITY_LABEL: Record<string, string> = {
  get LOW() {
    return i18n.t('assignmentsApi.thap')
  },
  get MEDIUM() {
    return i18n.t('assignmentsApi.trungBinh')
  },
  get HIGH() {
    return i18n.t('assignmentsApi.cao')
  },
  get URGENT() {
    return i18n.t('assignmentsApi.khanCap')
  },
}
export const CATEGORY_LABEL: Record<string, string> = {
  get STUDY() {
    return i18n.t('assignmentsApi.hocTap')
  },
  get WORK() {
    return i18n.t('assignmentsApi.congViec')
  },
  get PERSONAL() {
    return i18n.t('assignmentsApi.caNhan')
  },
  get PROJECT() {
    return i18n.t('assignmentsApi.duAn')
  },
  get OTHER() {
    return i18n.t('assignmentsApi.khac')
  },
}
/** Assignment status (PENDING / ACCEPTED / DECLINED / REVOKED), separate from the task status. */
export const ASSIGNMENT_STATUS_LABEL: Record<string, string> = {
  get PENDING() {
    return i18n.t('assignmentsApi.choPhanHoi')
  },
  get ACCEPTED() {
    return i18n.t('assignmentsApi.daNhan')
  },
  get DECLINED() {
    return i18n.t('assignmentsApi.daTuChoi')
  },
  get REVOKED() {
    return i18n.t('assignmentsApi.daThuHoi')
  },
}
export const TASK_STATUS_LABEL: Record<string, string> = {
  get TODO() {
    return i18n.t('assignmentsApi.canLam')
  },
  get IN_PROGRESS() {
    return i18n.t('assignmentsApi.dangThucHien')
  },
  get COMPLETED() {
    return i18n.t('assignmentsApi.hoanThanh')
  },
  get CANCELLED() {
    return i18n.t('assignmentsApi.daHuy')
  },
}

export function labelOf(labels: Record<string, string>, value: string | undefined): string {
  return labels[value ?? ''] ?? value ?? '—'
}

// ---------- create form validation ----------

export type NewTaskForm = {
  title: string
  description?: string
  priority: string
  category: string
  categoryOtherLabel?: string
  /** Raw text of the duration input (minutes). */
  duration: string
  /** Raw `datetime-local` value ("YYYY-MM-DDTHH:mm", account/local time) or empty. */
  deadline: string
  referenceLinks?: LinkDraft[]
  /** Task hierarchy (PR-T07b): id of the parent group task as select text; '' or absent = root task. */
  parentTaskId?: string
}

export type NewTaskErrors = Partial<
  Record<
    | 'title'
    | 'description'
    | 'priority'
    | 'category'
    | 'categoryOtherLabel'
    | 'duration'
    | 'deadline'
    | 'referenceLinks',
    string
  >
> & {
  linkRows?: Record<number, LinkRowError>
}

/** `{ parentTaskId }` for a positive integer id, else nothing (root task). */
function parentOf(raw: string | undefined): { parentTaskId?: number } {
  const text = (raw ?? '').trim()
  if (!/^\d+$/.test(text)) return {}
  const id = Number(text)
  return Number.isSafeInteger(id) && id > 0 ? { parentTaskId: id } : {}
}

/**
 * Validates the form and builds the `newTask` payload with the loaded group id. A valid deadline is sent as an ISO
 * timestamp; an empty one is left out. Custom category labels and ordered reference links follow the WP-5 contract.
 */
export function buildNewTask(
  form: NewTaskForm,
  groupId: number,
  deadlineResolver?: (local: string) => string | null,
): { ok: true; task: NewGroupTask } | { ok: false; errors: NewTaskErrors } {
  const errors: NewTaskErrors = {}
  const title = form.title.trim()
  if (!title) errors.title = i18n.t('assignmentsApi.nhapTieuDeCongViec')
  else if (codePointCount(title) > GROUP_TASK_TITLE_MAX) {
    errors.title = i18n.t('assignmentsApi.tieuDeToiDaGroup', { GROUP_TASK_TITLE_MAX })
  }

  const normalizedDescription = normalizeDescriptionText(form.description ?? '')
  if (codePointCount(normalizedDescription) > GROUP_TASK_DESCRIPTION_MAX) {
    errors.description = i18n.t('assignmentsApi.moTaToiDaGroup', { GROUP_TASK_DESCRIPTION_MAX })
  }

  if (!(PRIORITIES as readonly string[]).includes(form.priority)) {
    errors.priority = i18n.t('assignmentsApi.chonMucUuTien')
  }

  const catResult = normalizeCategorySelection(form.category, form.categoryOtherLabel, {
    allowUnlabeledLegacyOther: false,
  })
  if (!catResult.ok) {
    if (catResult.categoryError) errors.category = catResult.categoryError
    if (catResult.otherLabelError) errors.categoryOtherLabel = catResult.otherLabelError
  }

  const durationText = form.duration.trim()
  const duration = /^\d+$/.test(durationText) ? Number(durationText) : NaN
  if (!Number.isSafeInteger(duration) || duration < 1 || duration > MAX_INT32) {
    errors.duration = i18n.t('assignmentsApi.nhapThoiLuongLaSo')
  }

  let deadline: string | undefined
  if (form.deadline.trim()) {
    if (deadlineResolver) {
      const resolved = deadlineResolver(form.deadline)
      if (!resolved) errors.deadline = i18n.t('assignmentsApi.hanChotKhongHopLe')
      else deadline = resolved
    } else {
      const parsed = new Date(form.deadline)
      if (Number.isNaN(parsed.getTime()))
        errors.deadline = i18n.t('assignmentsApi.hanChotKhongHopLe')
      else deadline = parsed.toISOString()
    }
  }

  const linkCheck = normalizeReferenceLinks(form.referenceLinks ?? [])
  if (linkCheck.listError) errors.referenceLinks = linkCheck.listError
  if (Object.keys(linkCheck.rowErrors).length > 0) errors.linkRows = linkCheck.rowErrors

  if (Object.keys(errors).length > 0 || !catResult.ok) return { ok: false, errors }

  return {
    ok: true,
    task: {
      title,
      ...(normalizedDescription ? { description: normalizedDescription } : {}),
      priority: form.priority as TaskPriority,
      category: catResult.category,
      ...(catResult.category === 'OTHER' && catResult.categoryOtherLabel
        ? { categoryOtherLabel: catResult.categoryOtherLabel }
        : {}),
      estimatedDurationMinutes: Number(durationText),
      groupId,
      ...(deadline === undefined ? {} : { deadline }),
      ...(linkCheck.links.length > 0 ? { referenceLinks: linkCheck.links } : {}),
      ...parentOf(form.parentTaskId),
    },
  }
}
