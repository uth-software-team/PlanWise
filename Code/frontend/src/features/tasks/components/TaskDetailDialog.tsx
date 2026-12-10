import { useTranslation } from 'react-i18next'
import { NativeSelect } from '@/components/ui/native-select'
import { CalendarClock, Clock, FolderTree, ListPlus, MoveRight, Pencil, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { canAddSubtask, type TaskLevel } from '../hierarchy'
import { STATUS_LABELS, TASK_STATUSES, type TaskResponse, type TaskStatus } from '../types'
import { formatTaskDateTime } from '../taskTime'
import { CategoryBadge, OverdueBadge, PriorityBadge, StatusBadge } from './TaskBadges'
import { TaskProgressBar } from './TaskProgressBar'

interface TaskDetailDialogProps {
  task: TaskResponse | null
  isBusy: boolean
  /** Account IANA zone used to show the dates. */
  timeZone: string
  focusFallback?: () => HTMLElement | null
  onClose: () => void
  onEdit: (task: TaskResponse) => void
  onDelete: (task: TaskResponse) => void
  onStatusChange: (task: TaskResponse, nextStatus: TaskStatus) => Promise<void>
  /** Ancestors of the task, root first (empty for a root task or when unknown). */
  ancestorPath: readonly TaskLevel[]
  onAddSubtask: (task: TaskResponse) => void
  onViewSubtasks: (task: TaskResponse) => void
  onMove: (task: TaskResponse) => void
}

export function TaskDetailDialog({
  task,
  isBusy,
  timeZone,
  focusFallback,
  onClose,
  onEdit,
  onDelete,
  onStatusChange,
  ancestorPath,
  onAddSubtask,
  onViewSubtasks,
  onMove,
}: TaskDetailDialogProps) {
  const { t } = useTranslation()
  return (
    <GroupDialog
      open={task !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={task ? task.title : ''}
      description={
        task
          ? t('taskDetailDialog.maCongViecTaskidPhien', {
              taskId: task.id,
              taskVersion: task.version,
            })
          : undefined
      }
      focusFallback={focusFallback}
    >
      {task && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
            <CategoryBadge category={task.category} />
            <OverdueBadge overdue={task.overdue} />
          </div>

          {ancestorPath.length > 0 && (
            <p className="text-sm wrap-anywhere text-muted-foreground">
              <FolderTree aria-hidden="true" className="mr-1.5 inline h-4 w-4 align-text-bottom" />
              {t('taskHierarchy.parentPath')}: {ancestorPath.map((a) => a.title).join(' › ')}
            </p>
          )}

          {task.progress && (
            <div className="space-y-1.5 rounded-md border border-border p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t('taskHierarchy.progressLabel')}
              </p>
              <TaskProgressBar progress={task.progress} />
              {canAddSubtask(task) && (
                <p className="text-xs text-muted-foreground">
                  {task.progress.completionEligible
                    ? t('taskHierarchy.eligibleHint')
                    : t('taskHierarchy.notEligibleHint')}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {task.progress && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onViewSubtasks(task)}
              >
                <FolderTree className="h-4 w-4" />
                {t('taskHierarchy.viewSubtasks')}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy || !canAddSubtask(task)}
              title={canAddSubtask(task) ? undefined : t('taskHierarchy.frozenHint')}
              onClick={() => onAddSubtask(task)}
            >
              <ListPlus className="h-4 w-4" />
              {t('taskHierarchy.addSubtask')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              onClick={() => onMove(task)}
            >
              <MoveRight className="h-4 w-4" />
              {t('taskHierarchy.move')}
            </Button>
          </div>
          {!canAddSubtask(task) && (
            <p className="text-xs text-muted-foreground">{t('taskHierarchy.frozenHint')}</p>
          )}

          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t('taskDetailDialog.moTa')}
            </p>
            <p className="whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-3 text-sm wrap-anywhere text-foreground">
              {task.description.trim() ? task.description : t('taskDetailDialog.khongCoMoTaChi')}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-start gap-2.5 rounded-md border border-border p-3">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div className="text-sm">
                <p className="text-xs text-muted-foreground">{t('taskDetailDialog.hanChot')}</p>
                <p className="font-medium text-foreground">
                  {formatTaskDateTime(
                    task.deadline,
                    timeZone,
                    t('taskDetailDialog.khongDatHanChot'),
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-md border border-border p-3">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div className="text-sm">
                <p className="text-xs text-muted-foreground">{t('taskDetailDialog.thoiLuong')}</p>
                <p className="font-medium text-foreground">
                  {t('taskDetailDialog.uocTinhTaskestimateddurationminutesPhut', {
                    taskEstimatedDurationMinutes: task.estimatedDurationMinutes,
                  })}
                </p>
                {task.actualDurationMinutes !== null && (
                  <p className="text-xs text-muted-foreground">
                    {t('taskDetailDialog.thucTeTaskactualdurationminutesPhut', {
                      taskActualDurationMinutes: task.actualDurationMinutes,
                    })}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="detail-task-status">
              {t('taskDetailDialog.capNhatTrangThaiNhanh')}
            </Label>
            <NativeSelect
              id="detail-task-status"
              value={task.status}
              disabled={isBusy}
              onChange={(e) => {
                const next = e.target.value as TaskStatus
                if (next !== task.status) {
                  void onStatusChange(task, next)
                }
              }}
            >
              {TASK_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </NativeSelect>
          </div>

          <Separator />

          <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {t('taskDetailDialog.createdAt', {
                time: formatTaskDateTime(task.createdAt, timeZone, '—'),
              })}
            </span>
            <span>
              {t('taskDetailDialog.updatedAt', {
                time: formatTaskDateTime(task.updatedAt, timeZone, '—'),
              })}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="focus-visible:ring-ring"
              disabled={isBusy}
              onClick={() => onDelete(task)}
            >
              <Trash2 className="h-4 w-4" />
              {t('taskDetailDialog.xoa')}
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                {t('taskDetailDialog.dong')}
              </Button>
              <Button type="button" size="sm" disabled={isBusy} onClick={() => onEdit(task)}>
                <Pencil className="h-4 w-4" />
                {t('taskDetailDialog.chinhSua')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </GroupDialog>
  )
}
