import i18n from 'i18next'
import { ApiError } from '@/lib/apiClient'

import type { GroupTask } from './api/groupTasksApi'

/**
 * Task hierarchy texts for group tasks (PR-T07b, D19): the six hierarchy 409 codes, the parent line and the progress
 * text. Parents and progress come from the backend (`parentTaskId`, `progress`); nothing is derived here.
 */
const HIERARCHY_TEXT: Record<string, () => string> = {
  PARENT_NOT_ELIGIBLE: () => i18n.t('groupTaskHierarchy.errParentNotEligible'),
  TASK_HAS_OPEN_CHILDREN: () => i18n.t('groupTaskHierarchy.errHasOpenChildren'),
  TASK_HAS_CHILDREN: () => i18n.t('groupTaskHierarchy.errHasChildren'),
  PARENT_FROZEN: () => i18n.t('groupTaskHierarchy.errParentFrozen'),
  HIERARCHY_CYCLE: () => i18n.t('groupTaskHierarchy.errCycle'),
  HIERARCHY_DEPTH_EXCEEDED: () => i18n.t('groupTaskHierarchy.errDepth'),
}

/** Text of a hierarchy refusal, or null for any other error (the caller keeps its own text). */
export function hierarchyErrorText(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null
  return HIERARCHY_TEXT[error.code]?.() ?? null
}

/** "Việc con của: X" with the parent's title when it is on the loaded page, else its id. Null for a root task. */
export function parentLine(
  task: Pick<GroupTask, 'parentTaskId'>,
  tasks: readonly GroupTask[],
): string | null {
  if (task.parentTaskId === null) return null
  const parent = tasks.find((t) => t.id === task.parentTaskId)
  return parent
    ? i18n.t('groupTaskHierarchy.childOf', { title: parent.title })
    : i18n.t('groupTaskHierarchy.childOfId', { id: task.parentTaskId })
}

/** Parent candidates of a new group task: not COMPLETED or CANCELLED (PARENT_FROZEN). */
export function parentCandidates(tasks: readonly GroupTask[]): GroupTask[] {
  return tasks.filter((t) => t.status !== 'COMPLETED' && t.status !== 'CANCELLED')
}

export function progressLine(progress: NonNullable<GroupTask['progress']>): string {
  const text = i18n.t('groupTaskHierarchy.progressText', {
    completed: progress.completed,
    total: progress.total,
    percent: progress.percent,
  })
  return progress.cancelled > 0
    ? `${text} · ${i18n.t('groupTaskHierarchy.progressCancelled', { count: progress.cancelled })}`
    : text
}
