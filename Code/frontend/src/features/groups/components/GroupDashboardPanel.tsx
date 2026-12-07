import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { useEffect } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Layers,
  ListTodo,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'
import { StatusBadge } from '@/features/tasks/components/TaskBadges'
import { formatTaskDateTime, resolveTaskTimeZone } from '@/features/tasks/taskTime'
import { ApiError } from '@/lib/apiClient'
import { cn } from '@/lib/utils'

import type { GroupMember } from '../api/groupsApi'
import {
  emptyCompletionRateLabel,
  formatGroupCompletionRate,
  openGroupDashboard,
  reloadGroupDashboard,
  useGroupDashboard,
} from '../groupDashboardStore'
import {
  GROUP_DASHBOARD_CARD_LABELS,
  closeDashboardTaskDetail,
  closeGroupDashboardTasksPanel,
  fetchLatestDashboardTaskDetail,
  goToGroupDashboardTasksPage,
  openDashboardTaskDetail,
  openGroupDashboardTasks,
  reloadDashboardTaskDetail,
  reloadGroupDashboardTasks,
  saveDashboardTaskDetail,
  selectGroupDashboardCard,
  useGroupDashboardTasks,
  type GroupDashboardCard,
} from '../groupDashboardTasksStore'
import { assignmentStatusLabel, groupTaskErrorOf, unassignedLabel } from '../groupTaskLabels'
import { GroupTaskDetailDialog } from './GroupTaskDetailDialog'

const HEADING_ID = 'group-dashboard-heading'

type Props = {
  groupId: number
  members: readonly GroupMember[]
  isLeader?: boolean
  onTaskUpdated?: () => void
}

function memberLabel(members: readonly GroupMember[], userId: number): string {
  const found = members.find((member) => member.userId === userId)
  if (found?.fullName?.trim()) return found.fullName.trim()
  if (found?.email?.trim()) return found.email.trim()
  return i18n.t('groupDashboardPanel.thanhVienUserid', { userId })
}

function errorMessageOf(
  error: unknown,
  code: 'FORBIDDEN' | 'RESOURCE_NOT_FOUND' | 'OTHER',
): string {
  if (code === 'FORBIDDEN') return i18n.t('groupDashboardPanel.banKhongConQuyenXem')
  if (code === 'RESOURCE_NOT_FOUND') return i18n.t('groupDashboardPanel.nhomNayKhongConTon')
  if (error instanceof ApiError) {
    return i18n.t('groupDashboardPanel.khongTaiDuocTongQuan', { errorStatus: error.status })
  }
  return i18n.t('groupDashboardPanel.khongTheTaiTongQuan')
}

/**
 * WP-6a + WP-6d Group Dashboard (`GET /v1/groups/{groupId}/dashboard` + `GET /v1/groups/{groupId}/tasks`):
 * visible to any active group member. All five status cards are keyboard-accessible drill-down controls.
 */
export function GroupDashboardPanel({ groupId, members, isLeader = false, onTaskUpdated }: Props) {
  const { t } = useTranslation()
  const state = useGroupDashboard()
  const tasksState = useGroupDashboardTasks()
  const currentUser = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    currentUser.status === 'ready' ? currentUser.user.timezone : undefined,
  )

  useEffect(() => openGroupDashboard(groupId), [groupId])
  useEffect(() => openGroupDashboardTasks(groupId), [groupId])

  const loading = state.status === 'idle' || state.status === 'loading'
  const forbidden = state.status === 'error' && state.code !== 'OTHER'
  const data = 'data' in state ? state.data : undefined
  const ratePercent =
    data && data.completionRate !== null
      ? Math.max(0, Math.min(100, Math.round(data.completionRate * 100)))
      : null

  const listLoading = tasksState.status === 'loading'
  const listBlocked =
    tasksState.status === 'error' &&
    (tasksState.errorCode === 'FORBIDDEN' || tasksState.errorCode === 'RESOURCE_NOT_FOUND')
  const lastPage = Math.max(tasksState.totalPages - 1, 0)

  function handleReloadAll() {
    reloadGroupDashboard()
    if (tasksState.card !== null) {
      reloadGroupDashboardTasks()
    }
  }

  function cardButtonClass(card: GroupDashboardCard, baseBorder: string, activeRing: string) {
    return cn(
      'cursor-pointer rounded-lg border bg-background p-4 text-left transition-colors hover:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none',
      tasksState.card === card ? activeRing : baseBorder,
    )
  }

  return (
    <section
      aria-labelledby={HEADING_ID}
      aria-busy={loading}
      className="mt-6 rounded-xl border border-border bg-card p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id={HEADING_ID}
            tabIndex={-1}
            className="text-lg font-semibold text-foreground focus-visible:outline-none"
          >
            {t('groupDashboardPanel.tongQuanNhom')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('groupDashboardPanel.thongKeTienDoTy')}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={loading || listLoading || forbidden}
          onClick={handleReloadAll}
        >
          <RefreshCw
            aria-hidden="true"
            className={loading || listLoading ? 'animate-spin' : undefined}
          />
          {t('groupDashboardPanel.taiLai')}
        </Button>
      </div>

      {loading && !data && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          {t('groupDashboardPanel.dangTaiTongQuanNhom')}
        </p>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
            <span>{errorMessageOf(state.error, state.code)}</span>
          </div>
          {!forbidden && (
            <Button type="button" variant="outline" className="h-11" onClick={handleReloadAll}>
              {t('groupDashboardPanel.thuLai')}
            </Button>
          )}
        </div>
      )}

      {data && (
        <div className="mt-5 space-y-6">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <button
              type="button"
              aria-pressed={tasksState.card === 'TOTAL'}
              onClick={() => selectGroupDashboardCard('TOTAL')}
              className={cardButtonClass(
                'TOTAL',
                'border-border',
                'border-primary ring-2 ring-primary/20',
              )}
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>{t('groupDashboardPanel.tongCongViec')}</span>
                <Layers aria-hidden="true" className="size-4 text-primary" />
              </div>
              <p className="mt-2 text-2xl font-bold text-foreground">{data.totalTasks}</p>
            </button>

            <button
              type="button"
              aria-pressed={tasksState.card === 'TODO'}
              onClick={() => selectGroupDashboardCard('TODO')}
              className={cardButtonClass(
                'TODO',
                'border-border',
                'border-primary ring-2 ring-primary/20',
              )}
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>{t('groupDashboardPanel.canLam')}</span>
                <ListTodo aria-hidden="true" className="size-4 text-muted-foreground" />
              </div>
              <p className="mt-2 text-2xl font-bold text-foreground">{data.todo}</p>
            </button>

            <button
              type="button"
              aria-pressed={tasksState.card === 'IN_PROGRESS'}
              onClick={() => selectGroupDashboardCard('IN_PROGRESS')}
              className={cardButtonClass(
                'IN_PROGRESS',
                'border-border',
                'border-primary ring-2 ring-primary/20',
              )}
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>{t('groupDashboardPanel.dangThucHien')}</span>
                <ListTodo aria-hidden="true" className="size-4 text-primary" />
              </div>
              <p className="mt-2 text-2xl font-bold text-foreground">{data.inProgress}</p>
            </button>

            <button
              type="button"
              aria-pressed={tasksState.card === 'COMPLETED'}
              onClick={() => selectGroupDashboardCard('COMPLETED')}
              className={cardButtonClass(
                'COMPLETED',
                'border-success-border',
                'border-success ring-2 ring-success/25',
              )}
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>{t('groupDashboardPanel.hoanThanh')}</span>
                <CheckCircle2 aria-hidden="true" className="size-4 text-success" />
              </div>
              <p className="mt-2 text-2xl font-bold text-success">{data.completed}</p>
            </button>

            <button
              type="button"
              aria-pressed={tasksState.card === 'CANCELLED'}
              onClick={() => selectGroupDashboardCard('CANCELLED')}
              className={cardButtonClass(
                'CANCELLED',
                'border-border',
                'border-primary ring-2 ring-primary/20',
              )}
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>{t('groupDashboardPanel.daHuy')}</span>
                <XCircle aria-hidden="true" className="size-4 text-muted-foreground" />
              </div>
              <p className="mt-2 text-2xl font-bold text-muted-foreground">{data.cancelled}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('groupDashboardPanel.tachRiengKhoiTyLe')}
              </p>
            </button>
          </div>

          {tasksState.card !== null && (
            <section
              aria-labelledby="group-dashboard-tasks-heading"
              aria-busy={listLoading}
              className="rounded-lg border border-border bg-background p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3
                    id="group-dashboard-tasks-heading"
                    className="text-base font-semibold text-foreground"
                  >
                    {GROUP_DASHBOARD_CARD_LABELS[tasksState.card]}
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground" aria-live="polite">
                    {tasksState.status === 'ready'
                      ? t('groupDashboardPanel.tasksstatetotalelementsCongViecMuiGio', {
                          tasksStateTotalElements: tasksState.totalElements,
                          timeZone,
                        })
                      : t('groupDashboardPanel.muiGioTimezone', { timeZone })}
                  </p>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  className="h-10"
                  onClick={closeGroupDashboardTasksPanel}
                >
                  <X aria-hidden="true" className="size-4" />
                  {t('groupDashboardPanel.dong')}
                </Button>
              </div>

              {listLoading && tasksState.tasks.length === 0 && (
                <p role="status" className="mt-4 text-sm text-muted-foreground">
                  {t('groupDashboardPanel.dangTaiDanhSachCong')}
                </p>
              )}

              {tasksState.status === 'error' && (
                <div
                  role="alert"
                  className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
                >
                  <span>{groupTaskErrorOf(tasksState.error, 'list')}</span>
                  {!listBlocked && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-10"
                      onClick={reloadGroupDashboardTasks}
                    >
                      {t('groupDashboardPanel.thuLai')}
                    </Button>
                  )}
                </div>
              )}

              {tasksState.status === 'ready' && tasksState.tasks.length === 0 && (
                <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  {t('groupDashboardPanel.khongCoCongViecNao')}
                </p>
              )}

              {tasksState.tasks.length > 0 && (
                <ul className="mt-4 divide-y divide-border rounded-md border border-border bg-card">
                  {tasksState.tasks.map((task) => (
                    <li
                      key={task.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">{task.title}</span>
                          <StatusBadge status={task.status} />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {t('groupDashboardPanel.hanChot')}{' '}
                          {formatTaskDateTime(
                            task.deadline,
                            timeZone,
                            t('groupDashboardPanel.khongDatHanChot'),
                          )}{' '}
                          ·{' '}
                          {task.assignee
                            ? `${task.assignee.displayName} (${assignmentStatusLabel(task.assignee.assignmentStatus)})`
                            : unassignedLabel()}
                        </p>
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-10"
                        onClick={() => openDashboardTaskDetail(task.id)}
                      >
                        <Eye aria-hidden="true" className="size-4" />
                        {t('groupDashboardPanel.xemChiTiet')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              {tasksState.totalPages > 1 && (
                <nav
                  aria-label={t('groupDashboardPanel.phanTrangCongViecTheo')}
                  className="mt-4 flex items-center justify-between gap-3"
                >
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10"
                    disabled={listLoading || tasksState.page <= 0}
                    onClick={() => goToGroupDashboardTasksPage(tasksState.page - 1)}
                  >
                    <ChevronLeft aria-hidden="true" />
                    {t('groupDashboardPanel.trangTruoc')}
                  </Button>
                  <span className="text-sm text-muted-foreground" aria-live="polite">
                    {t('common.pageOf', {
                      page: tasksState.page + 1,
                      total: tasksState.totalPages,
                    })}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10"
                    disabled={listLoading || tasksState.page >= lastPage}
                    onClick={() => goToGroupDashboardTasksPage(tasksState.page + 1)}
                  >
                    {t('common.nextPage')}
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </nav>
              )}
            </section>
          )}

          <div className="rounded-lg border border-border bg-background p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  {t('groupDashboardPanel.tyLeHoanThanh')}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {data.completionDenominator > 0
                    ? t('groupDashboardPanel.datacompletedDatacompletiondenominatorCongViecKhong', {
                        dataCompleted: data.completed,
                        dataCompletionDenominator: data.completionDenominator,
                        dataCancelled: data.cancelled,
                      })
                    : t('groupDashboardPanel.khongTinhCongViecDa')}
                </p>
              </div>
              <span className="rounded-full bg-muted px-3 py-1 text-sm font-semibold text-foreground">
                {formatGroupCompletionRate(data.completionRate)}
              </span>
            </div>

            {ratePercent !== null ? (
              <div
                role="progressbar"
                aria-valuenow={ratePercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={t('groupDashboardPanel.tyLeHoanThanhCong')}
                className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-success transition-all duration-300"
                  style={{ width: `${ratePercent}%` }}
                />
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">{emptyCompletionRateLabel()}</p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-border bg-background p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-foreground">
                  {t('groupDashboardPanel.dongGopHoanThanh')}
                </h3>
                <span className="text-xs font-medium text-muted-foreground">
                  {t('groupDashboardPanel.tongHoanThanhDatacompleted', {
                    dataCompleted: data.completed,
                  })}
                </span>
              </div>

              {data.completed === 0 &&
              data.completedBy.length === 0 &&
              data.completedByFormerMembers === 0 &&
              data.completedUnattributed === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  {t('groupDashboardPanel.chuaCoCongViecNao')}
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-border text-sm">
                  {data.completedBy.map((item) => (
                    <li key={item.userId} className="flex items-center justify-between gap-2 py-2">
                      <span className="truncate text-foreground">
                        {memberLabel(members, item.userId)}
                      </span>
                      <span className="font-semibold text-foreground">{item.completedTasks}</span>
                    </li>
                  ))}
                  {data.completedByFormerMembers > 0 && (
                    <li className="flex items-center justify-between gap-2 py-2">
                      <span className="text-muted-foreground">
                        {t('groupDashboardPanel.cuuThanhVien')}
                      </span>
                      <span className="font-semibold text-foreground">
                        {data.completedByFormerMembers}
                      </span>
                    </li>
                  )}
                  {data.completedUnattributed > 0 && (
                    <li className="flex items-center justify-between gap-2 py-2">
                      <span className="text-muted-foreground">
                        {t('groupDashboardPanel.khongCoDuLieu')}
                      </span>
                      <span className="font-semibold text-foreground">
                        {data.completedUnattributed}
                      </span>
                    </li>
                  )}
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-border bg-background p-4">
              <h3 className="text-sm font-semibold text-foreground">
                {t('groupDashboardPanel.khoiLuongCongViecHien')}
              </h3>
              {data.workloads.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  {t('groupDashboardPanel.chuaCoThanhVienNao')}
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-border text-sm">
                  {data.workloads.map((item) => (
                    <li
                      key={item.assigneeUserId}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span className="truncate font-medium text-foreground">
                        {memberLabel(members, item.assigneeUserId)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t('groupDashboardPanel.daNhan')}{' '}
                        <strong className="text-foreground">{item.acceptedAssignments}</strong> ·
                        {t('groupDashboardPanel.choPhanHoi')}{' '}
                        <strong className="text-foreground">{item.pendingAssignments}</strong>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      <GroupTaskDetailDialog
        detail={tasksState.detail}
        timeZone={timeZone}
        canEdit={isLeader}
        focusFallback={() => document.getElementById(HEADING_ID)}
        onRequestClose={closeDashboardTaskDetail}
        onReload={reloadDashboardTaskDetail}
        onSave={saveDashboardTaskDetail}
        onLoadLatest={fetchLatestDashboardTaskDetail}
        onTaskUpdated={() => {
          reloadGroupDashboard()
          onTaskUpdated?.()
        }}
      />
    </section>
  )
}
