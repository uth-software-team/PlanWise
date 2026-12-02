import { CalendarClock, Clock, RefreshCw, UserRound } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { PriorityBadge, StatusBadge } from '@/features/tasks/components/TaskBadges'
import { formatTaskDateTime } from '@/features/tasks/taskTime'

import { groupTaskErrorOf, UNASSIGNED_LABEL, assignmentStatusLabel } from '../groupTaskLabels'
import { closeTaskDetail, reloadTaskDetail, type GroupTasksDetailState } from '../groupTasksStore'
import { GroupDialog } from './GroupDialog'

type Props = {
  detail: GroupTasksDetailState
  /** Account IANA zone used to show the deadline. */
  timeZone: string
  focusFallback?: () => HTMLElement | null
  onClose?: () => void
}

/** Read-only detail of one group task (WP-2b). The description is plain text: never rendered as HTML. */
export function GroupTaskDetailDialog({ detail, timeZone, focusFallback, onClose }: Props) {
  const task = detail.status === 'ready' ? detail.task : null
  const open = detail.status !== 'closed'

  function handleClose() {
    closeTaskDetail()
    onClose?.()
  }

  return (
    <GroupDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose()
      }}
      title={task ? task.title : 'Chi tiết công việc'}
      description={task ? `Mã công việc #${task.id}` : undefined}
      focusFallback={focusFallback}
    >
      {detail.status === 'loading' && (
        <p role="status" className="text-sm text-muted-foreground">
          Đang tải chi tiết công việc…
        </p>
      )}

      {detail.status === 'error' && (
        <div role="alert" className="space-y-3">
          <p className="text-sm text-destructive">{groupTaskErrorOf(detail.error, 'detail')}</p>
          {detail.code === 'OTHER' && (
            <Button type="button" variant="outline" className="h-11" onClick={reloadTaskDetail}>
              <RefreshCw aria-hidden="true" />
              Thử lại
            </Button>
          )}
        </div>
      )}

      {task && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Mô tả
            </p>
            <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-3 text-sm text-foreground">
              {task.description && task.description.trim()
                ? task.description
                : 'Không có mô tả chi tiết.'}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-start gap-2.5 rounded-md border border-border p-3">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="text-sm">
                <p className="text-xs text-muted-foreground">Hạn chót</p>
                <p className="font-medium text-foreground">
                  {formatTaskDateTime(task.deadline, timeZone, 'Không đặt hạn chót')}
                </p>
                <p className="text-xs text-muted-foreground">Múi giờ {timeZone}</p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-md border border-border p-3">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="text-sm">
                <p className="text-xs text-muted-foreground">Thời lượng ước tính</p>
                <p className="font-medium text-foreground">
                  {task.estimatedDurationMinutes === null ||
                  task.estimatedDurationMinutes === undefined
                    ? '—'
                    : `${task.estimatedDurationMinutes} phút`}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-md border border-border p-3">
            <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div className="text-sm">
              <p className="text-xs text-muted-foreground">Người thực hiện</p>
              {task.assignee ? (
                <p className="font-medium text-foreground">
                  {task.assignee.displayName}{' '}
                  <span className="font-normal text-muted-foreground">
                    ({assignmentStatusLabel(task.assignee.assignmentStatus)})
                  </span>
                </p>
              ) : (
                <p className="font-medium text-foreground">{UNASSIGNED_LABEL}</p>
              )}
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <Button type="button" variant="outline" className="h-11" onClick={handleClose}>
              Đóng
            </Button>
          </div>
        </div>
      )}
    </GroupDialog>
  )
}
