import { useTranslation } from 'react-i18next'
import { useEffect } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'
import { PriorityBadge, StatusBadge } from '@/features/tasks/components/TaskBadges'
import { formatTaskDateTime, resolveTaskTimeZone } from '@/features/tasks/taskTime'

import { parentLine } from '../groupTaskHierarchy'
import { assignmentStatusLabel, groupTaskErrorOf, unassignedLabel } from '../groupTaskLabels'
import {
  goToTasksPage,
  openGroupTasks,
  openTaskDetail,
  reloadGroupTasks,
  useGroupTasks,
} from '../groupTasksStore'
import { GroupTaskDetailDialog } from './GroupTaskDetailDialog'
import { GroupTaskProgress } from './GroupTaskProgress'

const HEADING_ID = 'group-tasks-heading'

type PanelProps = {
  groupId: number
  isLeader?: boolean
  initialTaskId?: number | null
  onClearInitialTaskId?: () => void
  onTaskUpdated?: () => void
}

/**
 * "Công việc chung" panel (WP-2b + WP-5): the non-deleted tasks of the group with their effective assignee.
 * Leader can edit tasks from the shared detail dialog; deadlines use the account zone, never the browser's.
 */
export function GroupTasksPanel({
  groupId,
  isLeader = false,
  initialTaskId = null,
  onClearInitialTaskId,
  onTaskUpdated,
}: PanelProps) {
  const { t } = useTranslation()
  const state = useGroupTasks()
  const current = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    current.status === 'ready' ? current.user.timezone : undefined,
  )

  useEffect(() => openGroupTasks(groupId), [groupId])

  useEffect(() => {
    if (
      typeof initialTaskId === 'number' &&
      Number.isSafeInteger(initialTaskId) &&
      initialTaskId > 0
    ) {
      openTaskDetail(initialTaskId)
    }
  }, [groupId, initialTaskId])

  const loading = state.status === 'idle' || state.status === 'loading'
  const forbidden = state.status === 'error' && state.errorCode !== 'OTHER'
  const showEmpty = state.status === 'ready' && state.tasks.length === 0
  const lastPage = Math.max(state.totalPages - 1, 0)

  return (
    <section
      aria-labelledby={HEADING_ID}
      aria-busy={loading}
      className="mt-6 rounded-xl border border-border bg-card p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id={HEADING_ID} className="text-lg font-semibold text-foreground">
            {t('groupTasksPanel.congViecChung')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
            {state.status === 'ready'
              ? t('groupTasksPanel.statetotalelementsCongViecMuiGio', {
                  stateTotalElements: state.totalElements,
                  timeZone,
                })
              : t('groupTasksPanel.muiGioTimezone', { timeZone })}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={loading || forbidden}
          onClick={reloadGroupTasks}
        >
          <RefreshCw aria-hidden="true" />
          {t('groupTasksPanel.taiLai')}
        </Button>
      </div>

      {loading && state.tasks.length === 0 && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          {t('groupTasksPanel.dangTaiCongViecCua')}
        </p>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
        >
          <span>{groupTaskErrorOf(state.error, 'list')}</span>
          {!forbidden && (
            <Button type="button" variant="outline" className="h-11" onClick={reloadGroupTasks}>
              {t('groupTasksPanel.thuLai')}
            </Button>
          )}
        </div>
      )}

      {showEmpty && (
        <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {t('groupTasksPanel.nhomChuaCoCongViec')}
        </p>
      )}

      {state.tasks.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-md border border-border">
          {state.tasks.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => openTaskDetail(task.id)}
                  className="min-h-11 max-w-full truncate rounded text-left text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {task.title}
                </button>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t('groupTasksPanel.deadlineLine', {
                    deadline: formatTaskDateTime(
                      task.deadline,
                      timeZone,
                      t('groupTasksPanel.noDeadline'),
                    ),
                  })}{' '}
                  ·{' '}
                  {task.assignee
                    ? `${task.assignee.displayName} (${assignmentStatusLabel(task.assignee.assignmentStatus)})`
                    : unassignedLabel()}
                </p>
                {task.parentTaskId !== null && (
                  <p className="mt-0.5 text-xs wrap-anywhere text-muted-foreground">
                    {parentLine(task, state.tasks)}
                  </p>
                )}
                {task.progress && (
                  <div className="mt-1.5">
                    <GroupTaskProgress progress={task.progress} />
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={task.status} />
                <PriorityBadge priority={task.priority} />
              </div>
            </li>
          ))}
        </ul>
      )}

      {state.totalPages > 1 && (
        <nav
          aria-label={t('groupTasksPanel.phanTrangCongViec')}
          className="mt-4 flex items-center justify-between gap-3"
        >
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={loading || state.page <= 0}
            onClick={() => goToTasksPage(state.page - 1)}
          >
            <ChevronLeft aria-hidden="true" />
            {t('groupTasksPanel.trangTruoc')}
          </Button>
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {t('common.pageOf', { page: state.page + 1, total: state.totalPages })}
          </span>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={loading || state.page >= lastPage}
            onClick={() => goToTasksPage(state.page + 1)}
          >
            {t('common.nextPage')}
            <ChevronRight aria-hidden="true" />
          </Button>
        </nav>
      )}

      <GroupTaskDetailDialog
        detail={state.detail}
        timeZone={timeZone}
        canEdit={isLeader}
        tasksOnPage={state.tasks}
        onClose={onClearInitialTaskId}
        onTaskUpdated={onTaskUpdated}
      />
    </section>
  )
}
