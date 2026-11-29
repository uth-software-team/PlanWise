import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, Undo2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import type { GroupMember } from '@/features/groups/api/groupsApi'
import { ConfirmDialog } from '@/features/groups/components/ConfirmDialog'
import { memberName } from '@/features/groups/labels'
import { ApiError } from '@/lib/apiClient'

import {
  ASSIGNMENT_STATUS_LABEL,
  canRevoke,
  labelOf,
  PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  type Assignment,
} from '../api/assignmentsApi'
import {
  openAssignments,
  refreshAssignments,
  revokeAssignment,
  useGroupAssignments,
  type RefreshResult,
  type RevokeFailure,
  type RevokeResult,
} from '../groupAssignmentsStore'
import { AssignTaskDialog } from './AssignTaskDialog'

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

const REVOKE_TEXT: Record<RevokeFailure, string> = {
  forbidden: 'Bạn không còn là trưởng nhóm. Thông tin nhóm đã được tải lại.',
  'group-missing': 'Nhóm không còn tồn tại. Thông tin đã được tải lại.',
  'assignment-missing': 'Giao việc này không còn tồn tại. Danh sách đã được tải lại.',
  conflict:
    'Giao việc này không còn thu hồi được (đã thay đổi trạng thái). Danh sách đã được tải lại.',
  other: 'Không thu hồi được. Vui lòng thử lại.',
}

/** Message for a finished revoke: null = success, undefined = dropped (another page/account), else the error. */
function revokeMessage(result: RevokeResult): string | null | undefined {
  if (result.status === 'ok') return null
  if (result.status === 'stale') return undefined
  if (result.status === 'locked') {
    return 'Quyền của bạn đang được kiểm tra lại. Vui lòng thử lại sau giây lát.'
  }
  if (result.status === 'busy') return 'Đang có thao tác khác. Vui lòng thử lại sau giây lát.'
  if (result.kind === 'other' && !(result.error instanceof ApiError)) return NETWORK
  return REVOKE_TEXT[result.kind]
}

function formatDeadline(iso: string | undefined): string {
  if (!iso) return 'Không có hạn chót'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? 'Không có hạn chót' : date.toLocaleString('vi-VN')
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

/** LEADER only (FE-AS-01): the group's assignments and "Thu hồi"; the page header opens "Giao việc". */
export function GroupAssignmentsPanel({
  groupId,
  members,
  myUserId,
  assignOpen,
  onAssignOpenChange,
}: PanelProps) {
  const { list, pendingWrite, listPending } = useGroupAssignments()
  // The last chosen row stays set while its dialog closes, so Radix can return focus before unmount.
  const [target, setTarget] = useState<Assignment | null>(null)
  const [revokeOpen, setRevokeOpen] = useState(false)
  const [notice, setNotice] = useState<'created' | 'created-list-failed' | null>(null)
  // An unconfirmed create keeps its draft in the dialog; the banner lets the user reopen it after checking the list.
  const [hasDraft, setHasDraft] = useState(false)
  // Opening the dialog (from here or the page header) clears the last notice; adjusted during render.
  const [wasAssignOpen, setWasAssignOpen] = useState(assignOpen)
  if (assignOpen !== wasAssignOpen) {
    setWasAssignOpen(assignOpen)
    if (assignOpen) setNotice(null)
  }

  useEffect(() => openAssignments(groupId, myUserId), [groupId, myUserId])

  const handleCreated = useCallback((listRefresh: Promise<RefreshResult>) => {
    setNotice('created')
    void listRefresh.then((result) => {
      if (result === 'error' || result === 'lost') setNotice('created-list-failed')
    })
  }, [])

  function nameOf(userId: number | undefined): string {
    const member = members.find((item) => item.userId === userId)
    const name = memberName(member, 'Thành viên')
    return userId === myUserId ? `${name} (bạn)` : name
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
          {list.items.map((assignment) => (
            <li
              key={assignment.id}
              className="flex flex-wrap items-start justify-between gap-3 py-4"
            >
              <div className="min-w-0 space-y-1">
                <p className="font-medium text-foreground">
                  {assignment.task?.title ?? 'Công việc không có tiêu đề'}
                </p>
                <p className="text-sm text-muted-foreground">
                  Giao cho {nameOf(assignment.assigneeUserId)} · Ưu tiên{' '}
                  {labelOf(PRIORITY_LABEL, assignment.task?.priority)} ·{' '}
                  {formatDeadline(assignment.task?.deadline)}
                </p>
                <p className="flex flex-wrap gap-2 text-xs">
                  <span className="rounded-full bg-primary/10 px-2.5 py-0.5 font-semibold text-primary">
                    Giao việc: {labelOf(ASSIGNMENT_STATUS_LABEL, assignment.assignmentStatus)}
                  </span>
                  <span className="rounded-full bg-muted px-2.5 py-0.5 font-semibold text-foreground">
                    Công việc: {labelOf(TASK_STATUS_LABEL, assignment.task?.taskStatus)}
                  </span>
                </p>
                {assignment.declineReason && (
                  <p className="text-sm text-foreground">
                    Lý do từ chối: {assignment.declineReason}
                  </p>
                )}
              </div>
              {canRevoke(assignment) && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  disabled={pendingWrite}
                  aria-label={`Thu hồi giao việc ${assignment.task?.title ?? ''}`.trim()}
                  onClick={() => {
                    setTarget(assignment)
                    setRevokeOpen(true)
                  }}
                >
                  <Undo2 aria-hidden="true" />
                  Thu hồi
                </Button>
              )}
            </li>
          ))}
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
        <ConfirmDialog
          open={revokeOpen}
          onOpenChange={setRevokeOpen}
          title="Thu hồi giao việc"
          confirmLabel="Thu hồi"
          destructive
          busy={pendingWrite}
          onConfirm={async () => revokeMessage(await revokeAssignment(target.id as number))}
          focusFallback={headingElement}
        >
          <p className="text-sm text-foreground">
            Thu hồi giao việc <strong className="font-semibold">{target.task?.title}</strong> cho{' '}
            {nameOf(target.assigneeUserId)}? Thành viên sẽ không còn thấy việc này để phản hồi.
          </p>
        </ConfirmDialog>
      )}
    </section>
  )
}
