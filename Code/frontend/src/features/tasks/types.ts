import i18n from 'i18next'
import type { components } from '@/api/schema'

type Schemas = components['schemas']
type SchemaTaskResponse = Schemas['TaskResponse']

export type TaskPriority = NonNullable<SchemaTaskResponse['priority']>
export type TaskCategory = NonNullable<SchemaTaskResponse['category']>
export type TaskStatus = NonNullable<SchemaTaskResponse['status']>
export type TaskStatusRequest = Schemas['TaskStatusRequest']

export type TaskResponse = Required<
  Omit<SchemaTaskResponse, 'groupId' | 'deadline' | 'actualDurationMinutes'>
> & {
  groupId: number | null
  deadline: string | null
  actualDurationMinutes: number | null
}

export interface TaskCreateRequest {
  title: string
  description: string
  deadline: string | null
  priority: TaskPriority
  category: TaskCategory
  estimatedDurationMinutes: number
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
