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
  revokeAssignment,
  useGroupAssignments,
  type LifecycleFailure,
  type LifecycleResult,
  type RefreshResult,
} from '../groupAssignmentsStore'
import { AssignTaskDialog } from './AssignTaskDialog'
import { ReasonActionDialog } from './ReasonActionDialog'
import { ReassignTaskDialog } from './ReassignTaskDialog'

const HEADING_ID = 'assignments-heading'
const NETWORK = 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.'

function headingElement(): HTMLElement | null {
  return document.getElementById(HEADING_ID)
}

function listErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    return `Không tải được danh sách giao việc (${error.status}). Vui lòng thử lại.`
  }
  return error === undefined ? 'Không tải được danh sách giao việc.' : NETWORK
}

const LIFECYCLE_TEXT: Record<LifecycleFailure, string> = {
  forbidden: 'Bạn không còn là trưởng nhóm. Thông tin nhóm đã được tải lại.',
  'group-missing': 'Nhóm không còn tồn tại. Thông tin đã được tải lại.',
  'assignment-missing': 'Giao việc này không còn tồn tại. Danh sách đã được tải lại.',
  'task-missing': 'Công việc này không còn tồn tại. Danh sách đã được tải lại.',
  'stale-version': 'Công việc vừa được cập nhật ở nơi khác. Danh sách đã được tải lại.',
  conflict:
    'Trạng thái công việc hoặc giao việc vừa thay đổi nên không thực hiện được. Danh sách đã được tải lại.',
  other: 'Không thực hiện được thao tác. Vui lòng thử lại.',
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
    return 'Quyền của bạn đang được kiểm tra lại. Vui lòng thử lại sau giây lát.'
  }
  if (result.status === 'busy') return 'Đang có thao tác khác. Vui lòng thử lại sau giây lát.'
  if (result.kind === 'other' && !(result.error instanceof ApiError)) return NETWORK
  return LIFECYCLE_TEXT[result.kind]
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

type ActiveAction = 'revoke' | 'reopen' | 'cancel' | 'reassign' | null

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
      label: 'Giao lại',
      ariaLabel: `Giao lại công việc ${title}`.trim(),
      icon: UserPlus,
    })
  }
  if (canReopen(assignment)) {
    actions.push({
      kind: 'reopen',
      label: 'Mở lại',
      ariaLabel: `Mở lại công việc ${title}`.trim(),
      icon: RotateCcw,
    })
  }
  if (canRevoke(assignment)) {
    actions.push({
      kind: 'revoke',
      label: 'Thu hồi',
      ariaLabel: `Thu hồi giao việc ${title}`.trim(),
      icon: Undo2,
    })
  }
  if (canCancelTask(assignment)) {
    actions.push({
      kind: 'cancel',
      label: 'Hủy việc',
      ariaLabel: `Hủy công việc ${title}`.trim(),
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
    const name = memberName(member, 'Thành viên')
    return userId === myUserId ? `${name} (bạn)` : name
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
            Phân công công việc
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Công việc bạn đã giao cho thành viên trong nhóm.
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
          Tải lại
        </Button>
      </div>

      <p role="status" aria-live="polite" className="mt-3 text-sm text-foreground">
        {notice === 'created' && 'Đã giao việc.'}
        {notice === 'reassigned' && 'Đã giao lại công việc.'}
        {notice === 'revoked' && 'Đã thu hồi giao việc (công việc vẫn mở để giao lại hoặc hủy).'}
        {notice === 'reopened' && 'Đã mở lại công việc cho người nhận.'}
        {notice === 'cancelled' && 'Đã hủy công việc.'}
        {notice === 'created-list-failed' &&
          'Đã giao việc, nhưng chưa tải lại được danh sách. Hãy bấm "Tải lại".'}
      </p>

      {hasDraft && !assignOpen && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted p-4 text-sm text-foreground"
        >
          <p>
            Lần giao việc gần nhất chưa xác nhận được kết quả. Hãy kiểm tra danh sách bên dưới; bản
            nháp của bạn vẫn được giữ.
          </p>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => onAssignOpenChange(true)}
          >
            Mở lại bản nháp
          </Button>
        </div>
      )}

      {list.status === 'forbidden' && (
        <div role="alert" className="mt-3 rounded-md border border-border bg-muted p-4 text-sm">
          Bạn không còn quyền xem danh sách giao việc của nhóm này. Quyền của bạn đang được cập
          nhật.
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
            Tải lại danh sách
          </Button>
        </div>
      )}

      {loading && (
        <p className="mt-4 text-center text-sm text-muted-foreground">
          Đang tải danh sách giao việc…
        </p>
      )}
      {list.status === 'ready' && list.items.length === 0 && (
        <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Chưa có công việc nào được giao.
        </p>
      )}

      {list.items.length > 0 && (
        <ul className="mt-4 divide-y divide-border">
          {list.items.map((assignment) => {
            const title = assignment.task?.title ?? 'Công việc không có tiêu đề'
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
                    Giao cho {nameOf(assignment.assigneeUserId)} · Ưu tiên{' '}
                    {labelOf(PRIORITY_LABEL, assignment.task?.priority)} ·{' '}
                    {formatTaskDateTime(assignment.task?.deadline, timeZone, 'Không có hạn chót')}
                  </p>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-primary/10 px-2.5 py-0.5 font-semibold text-primary">
                      Giao việc: {labelOf(ASSIGNMENT_STATUS_LABEL, assignment.assignmentStatus)}
                    </span>
                    <span className="rounded-full bg-muted px-2.5 py-0.5 font-semibold text-foreground">
                      Công việc: {labelOf(TASK_STATUS_LABEL, assignment.task?.taskStatus)}
                    </span>
                  </div>
                  {assignment.declineReason && (
                    <p className="text-sm text-foreground">
                      Lý do từ chối: {assignment.declineReason}
                    </p>
                  )}
                  {assignment.endedReasonText && (
                    <p className="text-sm text-foreground">
                      Lý do kết thúc: {assignment.endedReasonText}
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
                            aria-label={`Thao tác khác cho ${title}`.trim()}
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
            title="Thu hồi giao việc"
            reasonLabel="Lý do thu hồi"
            reasonPlaceholder="Nhập lý do thu hồi giao việc..."
            emptyReasonError="Vui lòng nhập lý do thu hồi."
            confirmLabel="Thu hồi"
            destructive
            busy={pendingWrite}
            focusFallback={headingElement}
            onConfirm={async (reason) => {
              const result = await revokeAssignment(target.id as number, reason)
              if (result.status === 'ok') setNotice('revoked')
              return lifecycleMessage(result, 'Vui lòng nhập lý do thu hồi.')
            }}
          >
            <p className="text-sm text-foreground">
              Thu hồi giao việc <strong className="font-semibold">{target.task?.title}</strong> cho{' '}
              {nameOf(target.assigneeUserId)}? Công việc sẽ không bị hủy và có thể giao lại cho
              thành viên khác.
            </p>
          </ReasonActionDialog>

          <ReasonActionDialog
            open={activeAction === 'reopen'}
            onOpenChange={(open) => {
              if (!open) setActiveAction(null)
            }}
            title="Mở lại công việc"
            reasonLabel="Lý do mở lại"
            reasonPlaceholder="Nhập lý do cần làm lại hoặc bổ sung..."
            emptyReasonError="Vui lòng nhập lý do mở lại."
            confirmLabel="Mở lại"
            busy={pendingWrite}
            focusFallback={headingElement}
            onConfirm={async (reason) => {
              const version = target.task?.taskVersion
              if (version === undefined) return 'Thiếu phiên bản công việc. Hãy tải lại danh sách.'
              const result = await reopenAssignment(target.id as number, reason, version)
              if (result.status === 'ok') setNotice('reopened')
              return lifecycleMessage(result, 'Vui lòng nhập lý do mở lại.')
            }}
          >
            <p className="text-sm text-foreground">
              Mở lại công việc <strong className="font-semibold">{target.task?.title}</strong> của{' '}
              {nameOf(target.assigneeUserId)} về trạng thái cần làm?
            </p>
          </ReasonActionDialog>

          <ReasonActionDialog
            open={activeAction === 'cancel'}
            onOpenChange={(open) => {
              if (!open) setActiveAction(null)
            }}
            title="Hủy công việc"
            reasonLabel="Lý do hủy"
            reasonPlaceholder="Nhập lý do hủy công việc..."
            emptyReasonError="Vui lòng nhập lý do hủy."
            confirmLabel="Hủy công việc"
            destructive
            busy={pendingWrite}
            focusFallback={headingElement}
            onConfirm={async (reason) => {
              const taskId = target.task?.taskId
              const version = target.task?.taskVersion
              if (taskId === undefined || version === undefined) {
                return 'Thiếu thông tin công việc. Hãy tải lại danh sách.'
              }
              const result = await cancelTask(taskId, reason, version)
              if (result.status === 'ok') setNotice('cancelled')
              return lifecycleMessage(result, 'Vui lòng nhập lý do hủy.')
            }}
          >
            <p className="text-sm text-foreground">
              Hủy hẳn công việc <strong className="font-semibold">{target.task?.title}</strong>? Các
              phiên lịch đề xuất liên quan chưa xác nhận có thể bị vô hiệu hóa.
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
