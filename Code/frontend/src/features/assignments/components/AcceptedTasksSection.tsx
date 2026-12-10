import { networkMessage } from '@/i18n/messages'
import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { NativeSelect } from '@/components/ui/native-select'
import { useEffect, useState } from 'react'
import { Eye } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useCurrentUser } from '@/features/auth/session'
import { GroupTaskDetailDialog } from '@/features/groups/components/GroupTaskDetailDialog'
import { formatTaskDateTime, resolveTaskTimeZone } from '@/features/tasks/taskTime'
import { ApiError } from '@/lib/apiClient'

import {
  ASSIGNEE_TASK_STATUSES,
  isAssigneeTaskStatus,
  isValidAssignmentId,
  labelOf,
  PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  type Assignment,
} from '../api/assignmentsApi'
import {
  canChangeTaskStatus,
  changeTaskStatus,
  closeAcceptedDetail,
  openAccepted,
  openAcceptedDetail,
  reloadAcceptedDetail,
  useAcceptedTasks,
  type ChangeResult,
} from '../acceptedTasksStore'
import { hierarchyErrorText } from '@/features/groups/groupTaskHierarchy'

export const ACCEPTED_HEADING_ID = 'accepted-heading'

function listErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    return i18n.t('acceptedTasksSection.khongTaiDuocDanhSach', { errorStatus: error.status })
  }
  return error === undefined
    ? i18n.t('acceptedTasksSection.khongTaiDuocDanhSach2')
    : networkMessage()
}

/** Message for a finished status change; null = nothing to say (ignored, dropped). */
function resultMessage(result: ChangeResult, title: string): string | null {
  switch (result.status) {
    case 'ok':
      return i18n.t('acceptedTasksSection.daCapNhatTitleTasktaskstatus', {
        title,
        taskTaskStatus: labelOf(TASK_STATUS_LABEL, result.item.task?.taskStatus),
      })
    case 'error':
      return result.error instanceof ApiError
        ? (hierarchyErrorText(result.error) ??
            i18n.t('acceptedTasksSection.khongDoiDuocTrangThai', {
              errorStatus: result.error.status,
            }))
        : networkMessage()
    case 'recovered': {
      if (result.outcome === 'unknown') {
        return i18n.t('acceptedTasksSection.chuaXacNhanDuocTrang')
      }
      if (result.outcome === 'gone') {
        return i18n.t('acceptedTasksSection.titleKhongConDuocGiao', { title })
      }
      // A parent completed too early (PARENT_NOT_ELIGIBLE / TASK_HAS_OPEN_CHILDREN) keeps its own text.
      const hierarchy = hierarchyErrorText(result.error)
      if (hierarchy) return hierarchy
      const stale = result.error instanceof ApiError && result.error.code === 'STALE_VERSION'
      return stale
        ? i18n.t('acceptedTasksSection.titleVuaDuocCapNhat', { title })
        : i18n.t('acceptedTasksSection.khongDoiDuocTrangThai2', { title })
    }
    default:
      return null
  }
}

/**
 * "Đã nhận" (FE-3, demo 4.9/4.12 + WP-5): the signed-in user's ACCEPTED assignments.
 * Clicking a title or "Xem chi tiết" opens the shared Group Task detail via `task.groupId` and `task.taskId`.
 */
export function AcceptedTasksSection() {
  const { t } = useTranslation()
  const { status, items, error, busyIds, lockedIds, detail } = useAcceptedTasks()
  const currentUser = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    currentUser.status === 'ready' ? currentUser.user.timezone : undefined,
  )
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => openAccepted(), [])

  async function change(item: Assignment, value: string) {
    if (item.id === undefined || !isAssigneeTaskStatus(value)) return
    setNotice(null)
    const title = item.task?.title ?? t('acceptedTasksSection.congViecKhongCoTieu')
    const result = await changeTaskStatus(item.id, value)
    setNotice(resultMessage(result, title))
  }

  const loading = status === 'idle' || (status === 'loading' && items.length === 0)

  return (
    <section aria-labelledby={ACCEPTED_HEADING_ID} className="mt-10">
      <h2 id={ACCEPTED_HEADING_ID} className="text-xl font-semibold text-foreground">
        {t('acceptedTasksSection.viecNhomDaNhan')}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {t('acceptedTasksSection.cacViecNhomBanDa')}
      </p>

      <p role="status" aria-live="polite" className="mt-3 min-h-5 text-sm text-foreground">
        {notice}
      </p>

      <div className="mt-2" aria-busy={loading}>
        {status === 'error' && (
          <p
            role="alert"
            className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
          >
            {listErrorText(error)}
          </p>
        )}

        {loading && (
          <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
            {t('acceptedTasksSection.dangTaiDanhSachViec')}
          </p>
        )}

        {status === 'ready' && items.length === 0 && (
          <p className="rounded-xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
            {t('acceptedTasksSection.banChuaNhanViecNhom')}
          </p>
        )}

        {items.length > 0 && (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {items.map((item) => {
              const id = item.id as number
              const busy = busyIds.includes(id)
              const locked = lockedIds.includes(id)
              const changeable = canChangeTaskStatus(item)
              const title = item.task?.title ?? t('acceptedTasksSection.congViecKhongCoTieu')
              const canOpenDetail =
                isValidAssignmentId(item.task?.groupId) && isValidAssignmentId(item.task?.taskId)
              const selectId = `task-status-${id}`
              const taskStatus = item.task?.taskStatus
              return (
                <li key={id} className="flex flex-wrap items-start justify-between gap-3 p-5">
                  <div className="min-w-0 flex-1 space-y-1">
                    {canOpenDetail ? (
                      <button
                        type="button"
                        onClick={() => void openAcceptedDetail(id)}
                        className="min-h-11 max-w-full truncate rounded text-left font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {title}
                      </button>
                    ) : (
                      <p className="font-medium text-foreground">{title}</p>
                    )}
                    <p className="text-sm text-muted-foreground">
                      {t('acceptedTasksSection.uuTienTaskpriority', {
                        taskPriority: labelOf(PRIORITY_LABEL, item.task?.priority),
                      })}{' '}
                      {formatTaskDateTime(
                        item.task?.deadline,
                        timeZone,
                        t('acceptedTasksSection.khongCoHanChot'),
                      )}
                    </p>
                    {locked && (
                      <p className="text-sm text-foreground">
                        {t('acceptedTasksSection.chuaXacNhanDuocTrang2')}
                      </p>
                    )}
                  </div>
                  <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
                    {canOpenDetail && (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11"
                        disabled={busy}
                        aria-label={t('acceptedTasksSection.xemChiTietTitle', { title })}
                        onClick={() => void openAcceptedDetail(id)}
                      >
                        <Eye aria-hidden="true" />
                        {t('acceptedTasksSection.chiTiet')}
                      </Button>
                    )}
                    <div className="w-full space-y-1 sm:w-48">
                      {changeable ? (
                        <Label htmlFor={selectId}>{t('acceptedTasksSection.trangThai')}</Label>
                      ) : (
                        <p className="text-sm font-medium text-foreground">
                          {t('acceptedTasksSection.trangThai')}
                        </p>
                      )}
                      {changeable ? (
                        <NativeSelect
                          id={selectId}
                          value={taskStatus}
                          disabled={busy || locked}
                          aria-describedby={busy ? `${selectId}-saving` : undefined}
                          onChange={(event) => void change(item, event.target.value)}
                        >
                          {ASSIGNEE_TASK_STATUSES.map((value) => (
                            <option key={value} value={value}>
                              {labelOf(TASK_STATUS_LABEL, value)}
                            </option>
                          ))}
                        </NativeSelect>
                      ) : (
                        <p className="flex h-11 items-center text-sm text-muted-foreground">
                          {labelOf(TASK_STATUS_LABEL, taskStatus)}
                        </p>
                      )}
                      {busy && (
                        <p id={`${selectId}-saving`} className="text-xs text-muted-foreground">
                          {t('acceptedTasksSection.dangLuu')}
                        </p>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <GroupTaskDetailDialog
        detail={detail}
        timeZone={timeZone}
        canEdit={false}
        onRequestClose={closeAcceptedDetail}
        onReload={() => void reloadAcceptedDetail()}
      />
    </section>
  )
}
