import { networkMessage } from '@/i18n/messages'
import { Trans, useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { useCallback, useEffect, useState } from 'react'
import { Ban, MoreHorizontal, RefreshCw, RotateCcw, Undo2, UserPlus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useCurrentUser } from '@/features/auth/session'
import type { GroupMember } from '@/features/groups/api/groupsApi'
import { openTaskDetail } from '@/features/groups/groupTasksStore'
import { memberName } from '@/features/groups/labels'
import { formatTaskDateTime, resolveTaskTimeZone } from '@/features/tasks/taskTime'
import { ApiError } from '@/lib/apiClient'

import {
  ASSIGNMENT_STATUS_LABEL,
  canCancelTask,
  canReassignTask,
  canReopen,
  canReopenTask,
  canRevoke,
  isValidAssignmentId,
  labelOf,
  PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  type Assignment,
} from '../api/assignmentsApi'
import {
  cancelTask,
  openAssignments,
  refreshAssignments,
  reopenAssignment,
  reopenTask,
  revokeAssignment,
  useGroupAssignments,
  type LifecycleFailure,
  type LifecycleResult,
  type RefreshResult,
} from '../groupAssignmentsStore'
import { AssignTaskDialog } from './AssignTaskDialog'
import { ReasonActionDialog } from './ReasonActionDialog'
import { ReassignTaskDialog } from './ReassignTaskDialog'
import { hierarchyErrorText } from '@/features/groups/groupTaskHierarchy'

const HEADING_ID = 'assignments-heading'

function headingElement(): HTMLElement | null {
  return document.getElementById(HEADING_ID)
}

function listErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    return i18n.t('groupAssignmentsPanel.khongTaiDuocDanhSach', { errorStatus: error.status })
  }
  return error === undefined
    ? i18n.t('groupAssignmentsPanel.khongTaiDuocDanhSach2')
    : networkMessage()
}

const LIFECYCLE_TEXT: Record<LifecycleFailure, string> = {
  get forbidden() {
    return i18n.t('groupAssignmentsPanel.banKhongConLaTruong')
  },
  get 'group-missing'() {
    return i18n.t('groupAssignmentsPanel.nhomKhongConTonTai')
  },
  get 'assignment-missing'() {
    return i18n.t('groupAssignmentsPanel.giaoViecNayKhongCon')
  },
  get 'task-missing'() {
    return i18n.t('groupAssignmentsPanel.congViecNayKhongCon')
  },
  get 'stale-version'() {
    return i18n.t('groupAssignmentsPanel.congViecVuaDuocCap')
  },
  get conflict() {
    return i18n.t('groupAssignmentsPanel.conflict')
  },
  get other() {
    return i18n.t('groupAssignmentsPanel.khongThucHienDuocThao')
  },
}

/** Message for a finished lifecycle write: null = success, undefined = dropped (another page/account), else error. */
function lifecycleMessage(
  result: LifecycleResult,
  invalidMessage: string,
): string | null | undefined {
  if (result.status === 'ok') return null
  if (result.status === 'stale') return undefined
  if (result.status === 'invalid') return invalidMessage
  if (result.status === 'locked') {
    return i18n.t('groupAssignmentsPanel.quyenCuaBanDangDuoc')
  }
  if (result.status === 'busy') return i18n.t('groupAssignmentsPanel.dangCoThaoTacKhac')
  if (result.kind === 'other' && !(result.error instanceof ApiError)) return networkMessage()
  // Cancel/complete refused by the task hierarchy (e.g. open subtasks): say why, not a generic conflict.
  return hierarchyErrorText(result.error) ?? LIFECYCLE_TEXT[result.kind]
}

type PanelProps = {
  /** The loaded group's id. The panel is mounted for the LEADER only, so it closes with the role. */
  groupId: number
  members: readonly GroupMember[]
  myUserId: number
  /** The "Giao việc mới" dialog; opened by the page header button (team design 03.09.34) or "Mở lại bản nháp". */
  assignOpen: boolean
  onAssignOpenChange: (open: boolean) => void
}

type ActiveAction = 'revoke' | 'reopen' | 'reopenTask' | 'cancel' | 'reassign' | null

type RowAction = {
  kind: Exclude<ActiveAction, null>
  label: string
  ariaLabel: string
  destructive?: boolean
  icon: typeof RotateCcw
}

function eligibleActionsFor(
  assignment: Assignment,
  allAssignments: readonly Assignment[],
  title: string,
): RowAction[] {
  const actions: RowAction[] = []
  if (canReassignTask(assignment, allAssignments)) {
    actions.push({
      kind: 'reassign',
      label: i18n.t('groupAssignmentsPanel.giaoLai'),
      ariaLabel: i18n.t('groupAssignmentsPanel.giaoLaiCongViecTitle', { title }).trim(),
      icon: UserPlus,
    })
  }
  if (canReopen(assignment)) {
    actions.push({
      kind: 'reopen',
      label: i18n.t('groupAssignmentsPanel.moLai'),
      ariaLabel: i18n.t('groupAssignmentsPanel.moLaiCongViecTitle', { title }).trim(),
      icon: RotateCcw,
    })
  }
  if (canReopenTask(assignment, allAssignments)) {
    actions.push({
      kind: 'reopenTask',
      label: i18n.t('groupAssignmentsPanel.moLai'),
      ariaLabel: i18n.t('groupAssignmentsPanel.moLaiCongViecTitle', { title }).trim(),
      icon: RotateCcw,
    })
  }
  if (canRevoke(assignment)) {
    actions.push({
      kind: 'revoke',
      label: i18n.t('groupAssignmentsPanel.thuHoi'),
      ariaLabel: i18n.t('groupAssignmentsPanel.thuHoiGiaoViecTitle', { title }).trim(),
      icon: Undo2,
    })
  }
  if (canCancelTask(assignment)) {
    actions.push({
      kind: 'cancel',
      label: i18n.t('groupAssignmentsPanel.huyViec'),
      ariaLabel: i18n.t('groupAssignmentsPanel.huyCongViecTitle', { title }).trim(),
      destructive: true,
      icon: Ban,
    })
  }
  return actions
}

/** LEADER only (FE-AS-01 + WP-5): the group's assignments, task-detail trigger, and lifecycle actions. */
export function GroupAssignmentsPanel({
  groupId,
  members,
  myUserId,
  assignOpen,
  onAssignOpenChange,
}: PanelProps) {
  const { t } = useTranslation()
  const { list, pendingWrite, listPending } = useGroupAssignments()
  const currentUser = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    currentUser.status === 'ready' ? currentUser.user.timezone : undefined,
  )
  // The last chosen row stays set while its dialog closes, so Radix can return focus before unmount.
  const [target, setTarget] = useState<Assignment | null>(null)
  const [activeAction, setActiveAction] = useState<ActiveAction>(null)
  const [notice, setNotice] = useState<
    'created' | 'reassigned' | 'revoked' | 'reopened' | 'cancelled' | 'created-list-failed' | null
  >(null)
  // An unconfirmed create keeps its draft in the dialog; the banner lets the user reopen it after checking the list.
  const [hasDraft, setHasDraft] = useState(false)
  // Opening the dialog (from here or the page header) clears the last notice; adjusted during render.
  const [wasAssignOpen, setWasAssignOpen] = useState(assignOpen)
  if (assignOpen !== wasAssignOpen) {
    setWasAssignOpen(assignOpen)
    if (assignOpen) setNotice(null)
  }

  useEffect(() => openAssignments(groupId, myUserId), [groupId, myUserId])

  const handleCreated = useCallback(
    (listRefresh: Promise<RefreshResult>) => {
      setNotice('created')
      void listRefresh.then((result) => {
        if (result === 'error' || result === 'lost') setNotice('created-list-failed')
      })
    },
    [setNotice],
  )

  const handleReassigned = useCallback(
    (listRefresh: Promise<RefreshResult>) => {
      setNotice('reassigned')
      void listRefresh.then((result) => {
        if (result === 'error' || result === 'lost') setNotice('created-list-failed')
      })
    },
    [setNotice],
  )

  function nameOf(userId: number | undefined): string {
    const member = members.find((item) => item.userId === userId)
    const name = memberName(member, t('groupAssignmentsPanel.thanhVien'))
    return userId === myUserId ? t('groupAssignmentsPanel.nameBan', { name }) : name
  }

  function triggerAction(assignment: Assignment, kind: Exclude<ActiveAction, null>) {
    setTarget(assignment)
    setActiveAction(kind)
  }

  const loading = list.status === 'idle' || (list.status === 'loading' && list.items.length === 0)

  return (
    <section
      aria-labelledby={HEADING_ID}
      aria-busy={loading}
      className="rounded-xl border border-border bg-card p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id={HEADING_ID}
            tabIndex={-1}
            className="text-lg font-semibold text-foreground focus-visible:outline-none"
          >
            {t('groupAssignmentsPanel.phanCongCongViec')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('groupAssignmentsPanel.congViecBanDaGiao')}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={pendingWrite || loading}
          onClick={() => void refreshAssignments()}
        >
          <RefreshCw aria-hidden="true" />
          {t('groupAssignmentsPanel.taiLai')}
        </Button>
      </div>

      <p role="status" aria-live="polite" className="mt-3 text-sm text-foreground">
        {notice === 'created' && t('groupAssignmentsPanel.daGiaoViec')}
        {notice === 'reassigned' && t('groupAssignmentsPanel.daGiaoLaiCongViec')}
        {notice === 'revoked' && t('groupAssignmentsPanel.daThuHoiGiaoViec')}
        {notice === 'reopened' && t('groupAssignmentsPanel.daMoLaiCongViec')}
        {notice === 'cancelled' && t('groupAssignmentsPanel.daHuyCongViec')}
        {notice === 'created-list-failed' && t('groupAssignmentsPanel.daGiaoViecNhungChua')}
      </p>

      {hasDraft && !assignOpen && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted p-4 text-sm text-foreground"
        >
          <p>{t('groupAssignmentsPanel.lanGiaoViecGanNhat')}</p>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => onAssignOpenChange(true)}
          >
            {t('groupAssignmentsPanel.moLaiBanNhap')}
          </Button>
        </div>
      )}

      {list.status === 'forbidden' && (
        <div role="alert" className="mt-3 rounded-md border border-border bg-muted p-4 text-sm">
          {t('groupAssignmentsPanel.banKhongConQuyenXem')}
        </div>
      )}
      {list.status === 'error' && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
        >
          <p>{listErrorText(list.error)}</p>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={pendingWrite}
            onClick={() => void refreshAssignments()}
          >
            <RefreshCw aria-hidden="true" />
            {t('groupAssignmentsPanel.taiLaiDanhSach')}
          </Button>
        </div>
      )}

      {loading && (
        <p className="mt-4 text-center text-sm text-muted-foreground">
          {t('groupAssignmentsPanel.dangTaiDanhSachGiao')}
        </p>
      )}
      {list.status === 'ready' && list.items.length === 0 && (
        <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {t('groupAssignmentsPanel.chuaCoCongViecNao')}
        </p>
      )}

      {list.items.length > 0 && (
        <ul className="mt-4 divide-y divide-border">
          {list.items.map((assignment) => {
            const title = assignment.task?.title ?? t('groupAssignmentsPanel.congViecKhongCoTieu')
            const taskId = assignment.task?.taskId
            const actions = eligibleActionsFor(assignment, list.items, title)
            const primary = actions[0]
            const secondary = actions.slice(1)
            const PrimaryIcon = primary?.icon
            return (
              <li
                key={assignment.id}
                className="flex flex-wrap items-start justify-between gap-3 py-4"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  {isValidAssignmentId(taskId) ? (
                    <button
                      type="button"
                      onClick={() => openTaskDetail(taskId)}
                      className="min-h-11 max-w-full truncate rounded text-left font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {title}
                    </button>
                  ) : (
                    <p className="font-medium text-foreground">{title}</p>
                  )}
                  <p className="text-sm text-muted-foreground">
                    {t('groupAssignmentsPanel.giaoChoAssignmentassigneeuseridUuTien', {
                      assignmentAssigneeUserId: nameOf(assignment.assigneeUserId),
                    })}{' '}
                    {labelOf(PRIORITY_LABEL, assignment.task?.priority)} ·{' '}
                    {formatTaskDateTime(
                      assignment.task?.deadline,
                      timeZone,
                      t('groupAssignmentsPanel.khongCoHanChot'),
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-primary/10 px-2.5 py-0.5 font-semibold text-primary">
                      {t('groupAssignmentsPanel.giaoViecAssignmentassignmentstatus', {
                        assignmentAssignmentStatus: labelOf(
                          ASSIGNMENT_STATUS_LABEL,
                          assignment.assignmentStatus,
                        ),
                      })}
                    </span>
                    <span className="rounded-full bg-muted px-2.5 py-0.5 font-semibold text-foreground">
                      {t('groupAssignmentsPanel.congViecTasktaskstatus', {
                        taskTaskStatus: labelOf(TASK_STATUS_LABEL, assignment.task?.taskStatus),
                      })}
                    </span>
                  </div>
                  {assignment.declineReason && (
                    <p className="text-sm text-foreground">
                      {t('groupAssignmentsPanel.lyDoTuChoiAssignmentdeclinereason', {
                        assignmentDeclineReason: assignment.declineReason,
                      })}
                    </p>
                  )}
                  {assignment.endedReasonText && (
                    <p className="text-sm text-foreground">
                      {t('groupAssignmentsPanel.lyDoKetThucAssignmentendedreasontext', {
                        assignmentEndedReasonText: assignment.endedReasonText,
                      })}
                    </p>
                  )}
                </div>

                {primary && PrimaryIcon && (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className={
                        primary.destructive
                          ? 'h-11 text-destructive hover:text-destructive'
                          : 'h-11'
                      }
                      disabled={pendingWrite}
                      aria-label={primary.ariaLabel}
                      onClick={() => triggerAction(assignment, primary.kind)}
                    >
                      <PrimaryIcon aria-hidden="true" />
                      {primary.label}
                    </Button>

                    {secondary.length > 0 && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="size-11"
                            disabled={pendingWrite}
                            aria-label={t('groupAssignmentsPanel.thaoTacKhacChoTitle', {
                              title,
                            }).trim()}
                          >
                            <MoreHorizontal aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {secondary.map((item) => {
                            const Icon = item.icon
                            return (
                              <DropdownMenuItem
                                key={item.kind}
                                variant={item.destructive ? 'destructive' : 'default'}
                                onSelect={() => triggerAction(assignment, item.kind)}
                              >
                                <Icon aria-hidden="true" />
                                <span>{item.label}</span>
                              </DropdownMenuItem>
                            )
                          })}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <AssignTaskDialog
        open={assignOpen}
        onOpenChange={onAssignOpenChange}
        groupId={groupId}
        members={members}
        myUserId={myUserId}
        pendingWrite={pendingWrite}
        listPending={listPending}
        onCreated={handleCreated}
        onDraftChange={setHasDraft}
      />

      {target && (
        <>
          <ReasonActionDialog
            open={activeAction === 'revoke'}
            onOpenChange={(open) => {
              if (!open) setActiveAction(null)
            }}
            title={t('groupAssignmentsPanel.thuHoiGiaoViec')}
            reasonLabel={t('groupAssignmentsPanel.lyDoThuHoi')}
            reasonPlaceholder={t('groupAssignmentsPanel.nhapLyDoThuHoi')}
            emptyReasonError={t('groupAssignmentsPanel.vuiLongNhapLyDo')}
            confirmLabel={t('groupAssignmentsPanel.thuHoi')}
            destructive
            busy={pendingWrite}
            focusFallback={headingElement}
            onConfirm={async (reason) => {
              const result = await revokeAssignment(target.id as number, reason)
              if (result.status === 'ok') setNotice('revoked')
              return lifecycleMessage(result, t('groupAssignmentsPanel.vuiLongNhapLyDo'))
            }}
          >
            <p className="text-sm text-foreground">
              <Trans
                i18nKey="groupAssignmentsPanel.revokeConfirm"
                values={{ title: target.task?.title, name: nameOf(target.assigneeUserId) }}
                components={{ b: <strong className="font-semibold" /> }}
              />
            </p>
          </ReasonActionDialog>

          <ReasonActionDialog
            open={activeAction === 'reopen'}
            onOpenChange={(open) => {
              if (!open) setActiveAction(null)
            }}
            title={t('groupAssignmentsPanel.moLaiCongViec')}
            reasonLabel={t('groupAssignmentsPanel.lyDoMoLai')}
            reasonPlaceholder={t('groupAssignmentsPanel.nhapLyDoCanLam')}
            emptyReasonError={t('groupAssignmentsPanel.vuiLongNhapLyDo2')}
            confirmLabel={t('groupAssignmentsPanel.moLai')}
            busy={pendingWrite}
            focusFallback={headingElement}
            onConfirm={async (reason) => {
              const version = target.task?.taskVersion
              if (version === undefined) return t('groupAssignmentsPanel.thieuPhienBanCongViec')
              const result = await reopenAssignment(target.id as number, reason, version)
              if (result.status === 'ok') setNotice('reopened')
              return lifecycleMessage(result, t('groupAssignmentsPanel.vuiLongNhapLyDo2'))
            }}
          >
            <p className="text-sm text-foreground">
              <Trans
                i18nKey="groupAssignmentsPanel.reopenConfirm"
                values={{ title: target.task?.title, name: nameOf(target.assigneeUserId) }}
                components={{ b: <strong className="font-semibold" /> }}
              />
            </p>
          </ReasonActionDialog>

          <ReasonActionDialog
            open={activeAction === 'reopenTask'}
            onOpenChange={(open) => {
              if (!open) setActiveAction(null)
            }}
            title={t('groupAssignmentsPanel.moLaiCongViec')}
            reasonLabel={t('groupAssignmentsPanel.lyDoMoLai')}
            reasonPlaceholder={t('groupAssignmentsPanel.nhapLyDoCanLam')}
            emptyReasonError={t('groupAssignmentsPanel.vuiLongNhapLyDo2')}
            confirmLabel={t('groupAssignmentsPanel.moLai')}
            busy={pendingWrite}
            focusFallback={headingElement}
            onConfirm={async (reason) => {
              const taskId = target.task?.taskId
              const version = target.task?.taskVersion
              if (taskId === undefined || version === undefined) {
                return t('groupAssignmentsPanel.thieuThongTinCongViec')
              }
              const result = await reopenTask(taskId, reason, version)
              if (result.status === 'ok') setNotice('reopened')
              return lifecycleMessage(result, t('groupAssignmentsPanel.vuiLongNhapLyDo2'))
            }}
          >
            <p className="text-sm text-foreground">
              <Trans
                i18nKey="groupAssignmentsPanel.reopenTaskConfirm"
                values={{ title: target.task?.title }}
                components={{ b: <strong className="font-semibold" /> }}
              />
            </p>
          </ReasonActionDialog>

          <ReasonActionDialog
            open={activeAction === 'cancel'}
            onOpenChange={(open) => {
              if (!open) setActiveAction(null)
            }}
            title={t('groupAssignmentsPanel.huyCongViec')}
            reasonLabel={t('groupAssignmentsPanel.lyDoHuy')}
            reasonPlaceholder={t('groupAssignmentsPanel.nhapLyDoHuyCong')}
            emptyReasonError={t('groupAssignmentsPanel.vuiLongNhapLyDo3')}
            confirmLabel={t('groupAssignmentsPanel.huyCongViec')}
            destructive
            busy={pendingWrite}
            focusFallback={headingElement}
            onConfirm={async (reason) => {
              const taskId = target.task?.taskId
              const version = target.task?.taskVersion
              if (taskId === undefined || version === undefined) {
                return t('groupAssignmentsPanel.thieuThongTinCongViec')
              }
              const result = await cancelTask(taskId, reason, version)
              if (result.status === 'ok') setNotice('cancelled')
              return lifecycleMessage(result, t('groupAssignmentsPanel.vuiLongNhapLyDo3'))
            }}
          >
            <p className="text-sm text-foreground">
              <Trans
                i18nKey="groupAssignmentsPanel.cancelConfirm"
                values={{ title: target.task?.title }}
                components={{ b: <strong className="font-semibold" /> }}
              />
            </p>
          </ReasonActionDialog>

          <ReassignTaskDialog
            open={activeAction === 'reassign'}
            onOpenChange={(open) => {
              if (!open) setActiveAction(null)
            }}
            groupId={groupId}
            target={target}
            members={members}
            myUserId={myUserId}
            pendingWrite={pendingWrite}
            listPending={listPending}
            onReassigned={handleReassigned}
            focusFallback={headingElement}
          />
        </>
      )}
    </section>
  )
}
