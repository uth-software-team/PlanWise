import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'
import type { PageResponse } from '@/features/tasks/types'

type Schemas = components['schemas']
type AssigneeSchema = Schemas['GroupTaskAssigneeResponse']
type TaskSchema = Schemas['GroupTaskResponse']
type DetailSchema = Schemas['GroupTaskDetailResponse']
type PageSchema = Schemas['PageResponseGroupTaskResponse']

/*
 * WP-2b read-only group tasks. Response types come from the generated OpenAPI schema. The snapshot has no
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

export type GroupTask = Required<Pick<TaskSchema, 'id' | 'title' | 'priority' | 'status'>> & {
  /** ISO-8601 instant or null. */
  deadline: string | null
  estimatedDurationMinutes: number
  /** Null while nobody (still an ACTIVE member) holds a PENDING/ACCEPTED assignment. */
  assignee: GroupTaskAssignee | null
}

export type GroupTaskDetail = GroupTask & { description: string }

export const GROUP_TASKS_PAGE_SIZE = 20

/** An assignee that is incomplete or not PENDING/ACCEPTED is not an effective assignee: shown as unassigned. */
function toAssignee(raw: AssigneeSchema | null | undefined): GroupTaskAssignee | null {
  if (!raw) return null
  const { userId, displayName, assignmentStatus } = raw
  if (typeof userId !== 'number' || typeof displayName !== 'string') return null
  if (assignmentStatus !== 'PENDING' && assignmentStatus !== 'ACCEPTED') return null
  return { userId, displayName, assignmentStatus }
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
): Promise<PageResponse<GroupTask>> {
  const raw = await apiRequest<PageSchema>(`/groups/${groupId}/tasks?page=${page}&size=${size}`)
  return toPage(raw)
}

/** GET /groups/{id}/tasks/{taskId}: 403 not an ACTIVE member, 404 missing group or task of another group. */
export async function getGroupTask(groupId: number, taskId: number): Promise<GroupTaskDetail> {
  const raw = await apiRequest<DetailSchema>(`/groups/${groupId}/tasks/${taskId}`)
  const task = toTask(raw)
  // The backend never sends a null description (an empty one is valid): missing or null is an invalid response.
  if (typeof raw.description !== 'string') throw new Error('Unreadable group task')
  return { ...task, description: raw.description }
}
