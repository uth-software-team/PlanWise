import type { components, operations } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'
import type { PageResponse, TaskCategory } from '@/features/tasks/types'

import { isSafeHttpUrl, type ReferenceLink } from '../groupTaskContent'

type Schemas = components['schemas']
type AssigneeSchema = Schemas['GroupTaskAssigneeResponse']
type TaskSchema = Schemas['GroupTaskResponse']
type DetailSchema = Schemas['GroupTaskDetailResponse']
type PageSchema = Schemas['PageResponseGroupTaskResponse']
type ReassignSchema = Schemas['Reassign']
type ProgressSchema = Schemas['TaskProgressView']
export type GroupTaskUpdateRequest = Schemas['GroupTaskUpdateRequest']
export type GroupTaskStatusFilter = NonNullable<
  NonNullable<operations['listTasks_1']['parameters']['query']>['status']
>

/*
 * WP-2b & WP-5 group tasks. Response types come from the generated OpenAPI schema. The snapshot has no
 * `required` and no nullable markers, so every field is optional there and the API sends `null` for an absent
 * deadline or assignee. This module normalizes at the boundary: `deadline` and `assignee` become `null` when
 * absent; `estimatedDurationMinutes` (list and detail) and `description` (detail) are never null in the backend, so a
 * response without them is invalid and throws, which the store shows as an error with Retry.
 */

/** The backend returns only PENDING or ACCEPTED assignees; the schema enum also lists DECLINED and REVOKED. */
export type GroupTaskAssignmentStatus = Extract<
  NonNullable<AssigneeSchema['assignmentStatus']>,
  'PENDING' | 'ACCEPTED'
>

export interface GroupTaskAssignee {
  userId: number
  displayName: string
  assignmentStatus: GroupTaskAssignmentStatus
}

export interface GroupTaskReassignRequirement {
  required: boolean
  remainingMinutesMin: number
  remainingMinutesMax: number
}

export type GroupTask = Required<Pick<TaskSchema, 'id' | 'title' | 'priority' | 'status'>> & {
  /** ISO-8601 instant or null. */
  deadline: string | null
  estimatedDurationMinutes: number
  /** Null while nobody (still an ACTIVE member) holds a PENDING/ACCEPTED assignment. */
  assignee: GroupTaskAssignee | null
  /** Task hierarchy (PR-T04): null for a root task. */
  parentTaskId: number | null
  /** Progress from the direct children; null for a leaf (no live child). Never computed in the FE. */
  progress: GroupTaskProgress | null
}

export interface GroupTaskProgress {
  total: number
  completed: number
  cancelled: number
  /** completed / (total - cancelled); null when every child is CANCELLED (Q2). */
  percent: number | null
  completionEligible: boolean
}

export type GroupTaskDetail = GroupTask & {
  description: string
  taskVersion: number | null
  category: TaskCategory | null
  categoryOtherLabel: string | null
  referenceLinks: ReferenceLink[]
  reassign: GroupTaskReassignRequirement | null
}

export const GROUP_TASKS_PAGE_SIZE = 20

/** An assignee that is incomplete or not PENDING/ACCEPTED is not an effective assignee: shown as unassigned. */
function toAssignee(raw: AssigneeSchema | null | undefined): GroupTaskAssignee | null {
  if (!raw) return null
  const { userId, displayName, assignmentStatus } = raw
  if (typeof userId !== 'number' || typeof displayName !== 'string') return null
  if (assignmentStatus !== 'PENDING' && assignmentStatus !== 'ACCEPTED') return null
  return { userId, displayName, assignmentStatus }
}

function toReferenceLinks(raw: DetailSchema['referenceLinks']): ReferenceLink[] {
  if (!Array.isArray(raw)) return []
  const result: ReferenceLink[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const url = typeof item.url === 'string' ? item.url.trim() : ''
    if (!url || !isSafeHttpUrl(url)) continue
    const label =
      typeof item.label === 'string' && item.label.trim() ? item.label.trim() : undefined
    result.push(label ? { url, label } : { url })
  }
  return result
}

function toReassign(raw: ReassignSchema | null | undefined): GroupTaskReassignRequirement | null {
  if (!raw || typeof raw.required !== 'boolean') return null
  return {
    required: raw.required,
    remainingMinutesMin:
      typeof raw.remainingMinutesMin === 'number' && Number.isSafeInteger(raw.remainingMinutesMin)
        ? raw.remainingMinutesMin
        : 1,
    remainingMinutesMax:
      typeof raw.remainingMinutesMax === 'number' && Number.isSafeInteger(raw.remainingMinutesMax)
        ? raw.remainingMinutesMax
        : 1,
  }
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/**
 * A progress the backend sent with consistent fields, else null (shown as a leaf). `percent` is null exactly when
 * every child is CANCELLED (Q2); the generated type has no null, so it is read as unknown.
 */
export function toProgress(raw: ProgressSchema | null | undefined): GroupTaskProgress | null {
  if (!raw || typeof raw !== 'object') return null
  const { total, completed, cancelled, completionEligible } = raw
  const percent: unknown = raw.percent
  if (!isCount(total) || total === 0 || !isCount(completed) || !isCount(cancelled)) return null
  if (completed + cancelled > total || typeof completionEligible !== 'boolean') return null
  const allCancelled = cancelled === total
  if (allCancelled ? percent !== null : !isCount(percent) || percent > 100) return null
  return {
    total,
    completed,
    cancelled,
    percent: allCancelled ? null : (percent as number),
    completionEligible,
  }
}

/** Throws on a row without the fields the UI needs, so an unreadable response shows the error state. */
function toTask(raw: TaskSchema | DetailSchema | null | undefined): GroupTask {
  if (
    !raw ||
    typeof raw.id !== 'number' ||
    typeof raw.title !== 'string' ||
    typeof raw.estimatedDurationMinutes !== 'number' ||
    raw.priority === undefined ||
    raw.status === undefined
  ) {
    throw new Error('Unreadable group task')
  }
  return {
    id: raw.id,
    title: raw.title,
    priority: raw.priority,
    status: raw.status,
    deadline: raw.deadline ?? null,
    estimatedDurationMinutes: raw.estimatedDurationMinutes,
    assignee: toAssignee(raw.assignee),
    parentTaskId:
      typeof raw.parentTaskId === 'number' &&
      Number.isSafeInteger(raw.parentTaskId) &&
      raw.parentTaskId > 0
        ? raw.parentTaskId
        : null,
    progress: toProgress(raw.progress),
  }
}

export function toGroupTaskDetail(raw: DetailSchema | null | undefined): GroupTaskDetail {
  const task = toTask(raw)
  // The backend never sends a null description (an empty one is valid): missing or null is an invalid response.
  if (!raw || typeof raw.description !== 'string') throw new Error('Unreadable group task')
  return {
    ...task,
    description: raw.description,
    taskVersion:
      typeof raw.taskVersion === 'number' &&
      Number.isSafeInteger(raw.taskVersion) &&
      raw.taskVersion >= 0
        ? raw.taskVersion
        : null,
    category: raw.category ?? null,
    categoryOtherLabel:
      typeof raw.categoryOtherLabel === 'string' && raw.categoryOtherLabel.trim()
        ? raw.categoryOtherLabel.trim()
        : null,
    referenceLinks: toReferenceLinks(raw.referenceLinks),
    reassign: toReassign(raw.reassign),
  }
}

function toPage(raw: PageSchema | null | undefined): PageResponse<GroupTask> {
  if (
    !raw ||
    !Array.isArray(raw.content) ||
    typeof raw.page !== 'number' ||
    typeof raw.size !== 'number' ||
    typeof raw.totalElements !== 'number' ||
    typeof raw.totalPages !== 'number'
  ) {
    throw new Error('Unreadable group task page')
  }
  return {
    content: raw.content.map(toTask),
    page: raw.page,
    size: raw.size,
    totalElements: raw.totalElements,
    totalPages: raw.totalPages,
    last: raw.last ?? raw.page >= raw.totalPages - 1,
  }
}

/** GET /groups/{id}/tasks: ACTIVE members only (403), 404 missing group; newest task id first. */
export async function listGroupTasks(
  groupId: number,
  page: number,
  size: number = GROUP_TASKS_PAGE_SIZE,
  status?: GroupTaskStatusFilter,
): Promise<PageResponse<GroupTask>> {
  const params = new URLSearchParams({ page: String(page), size: String(size) })
  if (status) params.set('status', status)
  const raw = await apiRequest<PageSchema>(`/groups/${groupId}/tasks?${params.toString()}`)
  return toPage(raw)
}

/** GET /groups/{id}/tasks/{taskId}: 403 not an ACTIVE member, 404 missing group or task of another group. */
export async function getGroupTask(groupId: number, taskId: number): Promise<GroupTaskDetail> {
  const raw = await apiRequest<DetailSchema>(`/groups/${groupId}/tasks/${taskId}`)
  return toGroupTaskDetail(raw)
}

/**
 * PUT /groups/{id}/tasks/{taskId} (200): current LEADER only (403), 409 STALE_VERSION or DATA_CONFLICT.
 * `deadline` must always be present (`null` clears it).
 */
export async function updateGroupTask(
  groupId: number,
  taskId: number,
  body: GroupTaskUpdateRequest,
): Promise<GroupTaskDetail> {
  const raw = await apiRequest<DetailSchema>(`/groups/${groupId}/tasks/${taskId}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
  return toGroupTaskDetail(raw)
}
