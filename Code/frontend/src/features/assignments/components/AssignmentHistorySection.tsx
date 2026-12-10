import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { useEffect } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink, History, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'
import type { GroupMember } from '@/features/groups/api/groupsApi'
import { formatTaskDateTime, resolveTaskTimeZone } from '@/features/tasks/taskTime'
import { ApiError } from '@/lib/apiClient'

import {
  ASSIGNMENT_STATUS_LABEL,
  TASK_STATUS_LABEL,
  labelOf,
  type AssignmentHistoryItem,
} from '../api/assignmentsApi'
import {
  goToGroupHistoryPage,
  goToMyHistoryPage,
  historyActorLabel,
  historyEventLabel,
  historyGroupNameOf,
  historyLiveTaskLink,
  historyReasonLabel,
  historyTaskTitleOf,
  openGroupHistory,
  openMyHistory,
  reloadGroupHistory,
  reloadMyHistory,
  useGroupHistory,
  useMyHistory,
  type HistoryErrorCode,
} from '../assignmentHistoryStore'

type Props =
  | {
      mode: 'personal'
      groupId?: never
      members?: never
    }
  | {
      mode: 'group'
      groupId: number
      members: readonly GroupMember[]
    }

function memberDisplayName(
  members: readonly GroupMember[] | undefined,
  userId: number | undefined,
): string | null {
  if (!members || userId === undefined) return null
  const found = members.find((member) => member.userId === userId)
  if (found?.fullName?.trim()) return found.fullName.trim()
  if (found?.email?.trim()) return found.email.trim()
  return i18n.t('assignmentHistorySection.thanhVienUserid', { userId })
}

function errorMessageOf(
  mode: 'personal' | 'group',
  errorCode: HistoryErrorCode | undefined,
  error: unknown,
): string {
  if (errorCode === 'FORBIDDEN') {
    return mode === 'group'
      ? i18n.t('assignmentHistorySection.chiTruongNhomMoiCo')
      : i18n.t('assignmentHistorySection.banKhongCoQuyenXem')
  }
  if (errorCode === 'RESOURCE_NOT_FOUND') {
    return i18n.t('assignmentHistorySection.nhomNayKhongConTon')
  }
  if (error instanceof ApiError) {
    return i18n.t('assignmentHistorySection.khongTaiDuocLichSu', { errorStatus: error.status })
  }
  return i18n.t('assignmentHistorySection.khongTheTaiLichSu')
}

function formatMinutesParts(item: AssignmentHistoryItem): string[] {
  const parts: string[] = []
  if (typeof item.budgetMinutes === 'number' && Number.isFinite(item.budgetMinutes)) {
    parts.push(
      i18n.t('assignmentHistorySection.nganSachItembudgetminutesPhut', {
        itemBudgetMinutes: item.budgetMinutes,
      }),
    )
  }
  if (typeof item.completedMinutes === 'number' && Number.isFinite(item.completedMinutes)) {
    parts.push(
      i18n.t('assignmentHistorySection.daHoanThanhItemcompletedminutesPhut', {
        itemCompletedMinutes: item.completedMinutes,
      }),
    )
  }
  if (typeof item.sessionMinutes === 'number' && Number.isFinite(item.sessionMinutes)) {
    parts.push(
      i18n.t('assignmentHistorySection.phienItemsessionminutesPhut', {
        itemSessionMinutes: item.sessionMinutes,
      }),
    )
  }
  return parts
}

/**
 * WP-6b Assignment History:
 * - `mode="personal"`: "Lịch sử của tôi" under `/tasks` (`GET /v1/assignments/history`).
 * - `mode="group"`: Leader-only history under `/groups/:groupId` (`GET /v1/groups/{groupId}/assignment-history`).
 */
export function AssignmentHistorySection(props: Props) {
  const { t } = useTranslation()
  const myState = useMyHistory()
  const groupState = useGroupHistory()
  const currentUser = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    currentUser.status === 'ready' ? currentUser.user.timezone : undefined,
  )

  const isPersonal = props.mode === 'personal'
  const groupId = props.mode === 'group' ? props.groupId : null

  useEffect(() => {
    if (isPersonal) return openMyHistory()
    if (groupId !== null) return openGroupHistory(groupId)
    return undefined
  }, [isPersonal, groupId])

  const state = isPersonal ? myState : groupState
  const loading = state.status === 'idle' || state.status === 'loading'
  const blocked =
    state.status === 'error' &&
    (state.errorCode === 'FORBIDDEN' || state.errorCode === 'RESOURCE_NOT_FOUND')
  const lastPage = Math.max(state.totalPages - 1, 0)
  const headingId = isPersonal
    ? 'my-assignment-history-heading'
    : 'group-assignment-history-heading'

  function reload() {
    if (isPersonal) reloadMyHistory()
    else reloadGroupHistory()
  }

  function goToPage(page: number) {
    if (isPersonal) goToMyHistoryPage(page)
    else goToGroupHistoryPage(page)
  }

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={loading}
      className="mt-6 rounded-xl border border-border bg-card p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id={headingId}
            className="flex items-center gap-2 text-lg font-semibold text-foreground"
          >
            <History aria-hidden="true" className="size-5 text-primary" />
            {isPersonal
              ? t('assignmentHistorySection.lichSuCuaToi')
              : t('assignmentHistorySection.lichSuPhanCong')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
            {isPersonal
              ? t('assignmentHistorySection.theoDoiCacLanDuoc')
              : t('assignmentHistorySection.nhatKyPhanCongVa')}
            {state.status === 'ready'
              ? t('assignmentHistorySection.statetotalelementsBanGhiMuiGio', {
                  stateTotalElements: state.totalElements,
                  timeZone,
                })
              : ''}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={loading || blocked}
          onClick={reload}
        >
          <RefreshCw aria-hidden="true" className={loading ? 'animate-spin' : undefined} />
          {t('assignmentHistorySection.taiLai')}
        </Button>
      </div>

      {loading && state.items.length === 0 && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          {t('assignmentHistorySection.dangTaiLichSuPhan')}
        </p>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          <span>{errorMessageOf(props.mode, state.errorCode, state.error)}</span>
          {!blocked && (
            <Button type="button" variant="outline" className="h-11" onClick={reload}>
              {t('assignmentHistorySection.thuLai')}
            </Button>
          )}
        </div>
      )}

      {state.status === 'ready' && state.items.length === 0 && (
        <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {t('assignmentHistorySection.chuaCoLichSuPhan')}
        </p>
      )}

      {state.items.length > 0 && (
        <ul className="mt-4 space-y-3">
          {state.items.map((item, index) => {
            const title = historyTaskTitleOf(item)
            const groupName = historyGroupNameOf(item)
            const liveLink = historyLiveTaskLink(item)
            const reasonLabel = historyReasonLabel(item.reasonCode)
            const minutesParts = formatMinutesParts(item)
            const assigneeName =
              props.mode === 'group' ? memberDisplayName(props.members, item.assigneeUserId) : null

            return (
              <li
                key={item.id ?? `${item.assignmentId ?? 'row'}-${item.seq ?? index}-${index}`}
                className="rounded-lg border border-border bg-background p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">{title}</span>
                      {item.assignmentId !== undefined && (
                        <Badge variant="neutral">
                          {t('assignmentHistorySection.phanCongItemassignmentid', {
                            itemAssignmentId: item.assignmentId,
                          })}
                          {item.seq !== undefined
                            ? t('assignmentHistorySection.lanItemseq', { itemSeq: item.seq })
                            : ''}
                        </Badge>
                      )}
                      <Badge variant="proposed">{historyEventLabel(item.eventType)}</Badge>
                    </div>

                    <p className="text-xs text-muted-foreground">
                      {isPersonal ? t('assignmentHistorySection.nhomGroupname', { groupName }) : ''}
                      {assigneeName
                        ? t('assignmentHistorySection.nguoiDuocGiaoAssigneename', { assigneeName })
                        : ''}
                      {t('assignmentHistorySection.thucHienBoiItemactortype', {
                        itemActorType: historyActorLabel(item.actorType),
                      })}{' '}
                      {formatTaskDateTime(
                        item.occurredAt,
                        timeZone,
                        t('assignmentHistorySection.khongRoThoiGian'),
                      )}
                    </p>
                  </div>

                  {liveLink && (
                    <Link
                      to={liveLink}
                      className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {t('assignmentHistorySection.moCongViec')}
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                    </Link>
                  )}
                </div>

                {(item.fromStatus ||
                  item.toStatus ||
                  item.taskStatusBefore ||
                  item.taskStatusAfter) && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {(item.fromStatus || item.toStatus) && (
                      <span>
                        {t('assignmentHistorySection.phanCong')}{' '}
                        {item.fromStatus ? labelOf(ASSIGNMENT_STATUS_LABEL, item.fromStatus) : '—'}{' '}
                        → {item.toStatus ? labelOf(ASSIGNMENT_STATUS_LABEL, item.toStatus) : '—'}
                      </span>
                    )}
                    {(item.fromStatus || item.toStatus) &&
                      (item.taskStatusBefore || item.taskStatusAfter) &&
                      ' · '}
                    {(item.taskStatusBefore || item.taskStatusAfter) && (
                      <span>
                        {t('assignmentHistorySection.congViec')}{' '}
                        {item.taskStatusBefore
                          ? labelOf(TASK_STATUS_LABEL, item.taskStatusBefore)
                          : '—'}{' '}
                        →{' '}
                        {item.taskStatusAfter
                          ? labelOf(TASK_STATUS_LABEL, item.taskStatusAfter)
                          : '—'}
                      </span>
                    )}
                  </p>
                )}

                {(reasonLabel || item.reasonText) && (
                  <p className="mt-2 text-sm text-foreground">
                    <span className="font-medium">{t('assignmentHistorySection.lyDo')} </span>
                    {reasonLabel}
                    {reasonLabel && item.reasonText ? ' — ' : ''}
                    {item.reasonText}
                  </p>
                )}

                {minutesParts.length > 0 && (
                  <p className="mt-1.5 text-xs text-muted-foreground">{minutesParts.join(' · ')}</p>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {state.totalPages > 1 && (
        <nav
          aria-label={t('assignmentHistorySection.phanTrangLichSuPhan')}
          className="mt-4 flex items-center justify-between gap-3"
        >
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={loading || state.page <= 0}
            onClick={() => goToPage(state.page - 1)}
          >
            <ChevronLeft aria-hidden="true" />
            {t('assignmentHistorySection.trangTruoc')}
          </Button>
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {t('common.pageOf', { page: state.page + 1, total: state.totalPages })}
          </span>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={loading || state.page >= lastPage}
            onClick={() => goToPage(state.page + 1)}
          >
            {t('common.nextPage')}
            <ChevronRight aria-hidden="true" />
          </Button>
        </nav>
      )}
    </section>
  )
}
