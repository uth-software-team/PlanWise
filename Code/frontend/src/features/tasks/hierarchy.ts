import i18n from 'i18next'
import type { TaskAncestor, TaskListFilters, TaskProgress, TaskResponse } from './types'

/** One step of the drill-down path shown above the list (root first). */
export interface TaskLevel {
  id: number
  title: string
}

/** List filters of a level: the root list shows root tasks only, a task's level shows its direct children. */
export function levelFilters(
  path: readonly TaskLevel[],
): Pick<TaskListFilters, 'parentTaskId' | 'rootOnly'> {
  const current = path.at(-1)
  return current ? { parentTaskId: current.id } : { rootOnly: true }
}

/** The path after opening a task's children from the level that lists it. */
export function enterLevel(
  path: readonly TaskLevel[],
  task: Pick<TaskResponse, 'id' | 'title'>,
): TaskLevel[] {
  return [...path, { id: task.id, title: task.title }]
}

/**
 * Ancestors of a task, root first. Single-task responses carry them (nearest first from the backend, cut at a
 * broken link); list items do not, so the drill-down path is used when it ends at the task's parent.
 */
export function ancestorPathOf(
  task: Pick<TaskResponse, 'parentTaskId' | 'ancestors'>,
  path: readonly TaskLevel[],
): TaskLevel[] {
  if (task.parentTaskId === null) return []
  if (task.ancestors)
    return [...task.ancestors].reverse().map((a: TaskAncestor) => ({ id: a.id, title: a.title }))
  return path.at(-1)?.id === task.parentTaskId ? [...path] : []
}

/** A COMPLETED or CANCELLED task is frozen and cannot get a new child (Q11, PARENT_FROZEN). */
export function canAddSubtask(task: Pick<TaskResponse, 'status'>): boolean {
  return task.status !== 'COMPLETED' && task.status !== 'CANCELLED'
}

/** Tasks offered as a new parent: never the task itself nor a frozen task; cycles are refused by the backend. */
export function moveCandidates(
  tasks: readonly TaskResponse[],
  moving: Pick<TaskResponse, 'id'>,
): TaskResponse[] {
  return tasks.filter((t) => t.id !== moving.id && canAddSubtask(t))
}

/**
 * "1/2 subtasks completed (50%) · 1 subtask cancelled": the count is over the children that are not CANCELLED, as
 * the backend's percent. Every child CANCELLED (percent null, Q2) → "—" with the cancelled count. Shared by personal
 * and group tasks.
 */
export function progressText(
  progress: Pick<TaskProgress, 'total' | 'completed' | 'cancelled' | 'percent'>,
): string {
  const counted = progress.total - progress.cancelled
  if (progress.percent === null || counted <= 0) {
    return i18n.t('taskHierarchy.progressAllCancelled', { count: progress.cancelled })
  }
  const text = i18n.t('taskHierarchy.progressText', {
    completed: progress.completed,
    counted,
    percent: progress.percent,
  })
  return progress.cancelled > 0
    ? `${text} · ${i18n.t('taskHierarchy.progressCancelled', { count: progress.cancelled })}`
    : text
}

/** Width of the progress bar in percent; 0 when there is no percent (every child cancelled). */
export function progressWidth(progress: Pick<TaskProgress, 'percent'>): number {
  return progress.percent === null ? 0 : Math.max(0, Math.min(100, progress.percent))
}
