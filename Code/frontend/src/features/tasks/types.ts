import i18n from 'i18next'
import type { components } from '@/api/schema'

type Schemas = components['schemas']
type SchemaTaskResponse = Schemas['TaskResponse']

export type TaskPriority = NonNullable<SchemaTaskResponse['priority']>
export type TaskCategory = NonNullable<SchemaTaskResponse['category']>
export type TaskStatus = NonNullable<SchemaTaskResponse['status']>
export type TaskStatusRequest = Schemas['TaskStatusRequest']

/**
 * Progress of a parent from its direct children (D19); null on a leaf. `percent` = completed / (total - cancelled),
 * null when every child is CANCELLED (Q2): the generated schema has no null, so it is typed by hand.
 */
export type TaskProgress = Omit<Required<Schemas['TaskProgressResponse']>, 'percent'> & {
  percent: number | null
}
/** One ancestor of a task; the backend sends them nearest first. */
export type TaskAncestor = Required<Schemas['TaskAncestorResponse']>

export type TaskResponse = Required<
  Omit<
    SchemaTaskResponse,
    'groupId' | 'deadline' | 'actualDurationMinutes' | 'parentTaskId' | 'progress' | 'ancestors'
  >
> & {
  groupId: number | null
  deadline: string | null
  actualDurationMinutes: number | null
  /** Null for a root task. */
  parentTaskId: number | null
  /** Null for a leaf (no live child). */
  progress: TaskProgress | null
  /** Nearest first; only on get/create/move responses, null (or absent) in lists. */
  ancestors?: TaskAncestor[] | null
}

export interface TaskCreateRequest {
  title: string
  description: string
  deadline: string | null
  priority: TaskPriority
  category: TaskCategory
  estimatedDurationMinutes: number
  /** Parent of a new subtask (same owner, personal); omitted for a root task. */
  parentTaskId?: number
}

/**
 * Body of PATCH /tasks/{id}/parent. Typed by hand: the generated schema says `number`, but the backend requires the
 * key and accepts null, which moves the task to the root (also the repair of a broken parent link).
 */
export interface TaskMoveRequest {
  parentTaskId: number | null
  version: number
}

export interface TaskUpdateRequest {
  title: string
  description: string
  deadline: string | null
  priority: TaskPriority
  category: TaskCategory
  estimatedDurationMinutes: number
  actualDurationMinutes: number | null
  version: number
}

export interface PageResponse<T> {
  content: T[]
  page: number
  size: number
  totalElements: number
  totalPages: number
  last: boolean
}

export interface TaskListFilters {
  status?: TaskStatus
  priority?: TaskPriority
  deadlineFrom?: string
  deadlineTo?: string
  /** Children of this task only. Never together with rootOnly (400). */
  parentTaskId?: number
  /** Root tasks only. */
  rootOnly?: boolean
  page?: number
  size?: number
}

export const TASK_PRIORITIES: readonly TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']
export const TASK_CATEGORIES: readonly TaskCategory[] = [
  'STUDY',
  'WORK',
  'PERSONAL',
  'PROJECT',
  'OTHER',
]
export const TASK_STATUSES: readonly TaskStatus[] = [
  'TODO',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
]

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  get LOW() {
    return i18n.t('tasksTypes.thap')
  },
  get MEDIUM() {
    return i18n.t('tasksTypes.trungBinh')
  },
  get HIGH() {
    return i18n.t('tasksTypes.cao')
  },
  get URGENT() {
    return i18n.t('tasksTypes.khanCap')
  },
}

export const CATEGORY_LABELS: Record<TaskCategory, string> = {
  get STUDY() {
    return i18n.t('tasksTypes.hocTap')
  },
  get WORK() {
    return i18n.t('tasksTypes.congViec')
  },
  get PERSONAL() {
    return i18n.t('tasksTypes.caNhan')
  },
  get PROJECT() {
    return i18n.t('tasksTypes.duAn')
  },
  get OTHER() {
    return i18n.t('tasksTypes.khac')
  },
}

export const STATUS_LABELS: Record<TaskStatus, string> = {
  get TODO() {
    return i18n.t('tasksTypes.canLam')
  },
  get IN_PROGRESS() {
    return i18n.t('tasksTypes.dangLam')
  },
  get COMPLETED() {
    return i18n.t('tasksTypes.hoanThanh')
  },
  get CANCELLED() {
    return i18n.t('tasksTypes.daHuy')
  },
}
