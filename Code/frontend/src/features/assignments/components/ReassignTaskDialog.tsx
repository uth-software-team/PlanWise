import { useRef, useState, type FormEvent } from 'react'
import { RefreshCw, Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { FormAlert, FormField } from '@/features/auth/components/FormField'
import type { GroupMember } from '@/features/groups/api/groupsApi'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { memberName } from '@/features/groups/labels'
import { ApiError } from '@/lib/apiClient'
import { cn } from '@/lib/utils'

import { assignableMembers, parseRemainingMinutes, type Assignment } from '../api/assignmentsApi'
import {
  reassignAssignment,
  refreshAssignments,
  type RefreshResult,
} from '../groupAssignmentsStore'

const NETWORK = 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.'

function reassignErrorText(error: unknown): string {
  if (!(error instanceof ApiError)) return NETWORK
  switch (error.code) {
    case 'INVALID_INPUT':
      return error.message
        ? `Không giao lại được việc: ${error.message}`
        : 'Không giao lại được việc. Hãy kiểm tra người nhận hoặc thời lượng còn lại.'
    case 'FORBIDDEN':
      return 'Bạn không còn là trưởng nhóm. Thông tin nhóm đã được tải lại.'
    case 'RESOURCE_NOT_FOUND':
      return 'Không tìm thấy công việc hoặc nhóm. Danh sách đã được tải lại.'
    case 'ASSIGNMENT_ALREADY_ACTIVE':
      return 'Công việc này đang có người nhận. Danh sách đã được tải lại.'
    case 'DATA_CONFLICT':
      return 'Trạng thái công việc vừa thay đổi nên chưa thể giao lại. Danh sách đã được tải lại.'
    default:
      return `Không giao lại được việc (${error.status}). Vui lòng thử lại.`
  }
}

function remainingMinutesServerFeedback(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined
  if (
    typeof error.fieldErrors.remainingMinutes === 'string' &&
    error.fieldErrors.remainingMinutes
  ) {
    return error.fieldErrors.remainingMinutes
  }
  return undefined
}

type ReassignTaskDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: Assignment | null
  members: readonly GroupMember[]
  myUserId: number
  pendingWrite: boolean
  listPending: boolean
  onReassigned: (listRefresh: Promise<RefreshResult>) => void
  focusFallback?: () => HTMLElement | null
}

/**
 * LEADER reassigns an existing `taskId` through `POST /v1/assignments`.
 * `remainingMinutes` is optional and clearable: the backend DTO carries no signal for whether it is
 * required or forbidden, and `fieldErrors.remainingMinutes` does not distinguish required, out-of-range,
 * or forbidden input, so server feedback is shown verbatim and the form stays editable.
 */
export function ReassignTaskDialog({
  open,
  onOpenChange,
  target,
  members,
  myUserId,
  pendingWrite,
  listPending,
  onReassigned,
  focusFallback,
}: ReassignTaskDialogProps) {
  const [assignee, setAssignee] = useState('')
  const [remaining, setRemaining] = useState('')
  const [assigneeError, setAssigneeError] = useState<string | undefined>()
  const [remainingError, setRemainingError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | null>(null)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)

  const candidates = assignableMembers(members)
  const taskId = target?.task?.taskId

  function resetForm() {
    setAssignee('')
    setRemaining('')
    setAssigneeError(undefined)
    setRemainingError(undefined)
    setFormError(null)
    setUnconfirmed(false)
    setRefreshNote(null)
  }

  function handleOpenChange(next: boolean) {
    if (!next && submittingRef.current) return
    if (!next) resetForm()
    onOpenChange(next)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingRef.current || refreshing || listPending || !taskId) return
    setFormError(null)
    setRefreshNote(null)
    setAssigneeError(undefined)
    setRemainingError(undefined)

    const assigneeId = Number(assignee)
    if (!candidates.some((member) => member.userId === assigneeId)) {
      setAssigneeError('Chọn người nhận việc.')
      return
    }

    let remainingMinutes: number | undefined
    if (remaining.trim() !== '') {
      const parsed = parseRemainingMinutes(remaining)
      if (!parsed.ok) {
        setRemainingError(parsed.error)
        return
      }
      remainingMinutes = parsed.value
    }

    submittingRef.current = true
    setSubmitting(true)
    let result: Awaited<ReturnType<typeof reassignAssignment>>
    try {
      result = await reassignAssignment(assigneeId, taskId, remainingMinutes)
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }

    if (result.status === 'created') {
      resetForm()
      onOpenChange(false)
      onReassigned(result.listRefresh)
    } else if (result.status === 'busy') {
      setFormError('Đang tải lại danh sách. Vui lòng đợi rồi gửi lại.')
    } else if (result.status === 'locked') {
      setFormError('Quyền của bạn đang được kiểm tra lại. Vui lòng thử lại sau giây lát.')
    } else if (result.status === 'unconfirmed') {
      setUnconfirmed(true)
    } else if (result.status === 'error') {
      const fieldMsg = remainingMinutesServerFeedback(result.error)
      if (fieldMsg) setRemainingError(fieldMsg)
      setFormError(reassignErrorText(result.error))
    }
  }

  async function handleRefresh() {
    setRefreshing(true)
    const result = await refreshAssignments()
    setRefreshing(false)
    if (result === 'ok') {
      resetForm()
      onOpenChange(false)
    } else if (result === 'locked') {
      setRefreshNote('Quyền của bạn đang được kiểm tra lại. Vui lòng thử lại sau giây lát.')
    } else if (result === 'error') {
      setRefreshNote('Chưa tải lại được danh sách. Vui lòng thử lại.')
    } else if (result === 'lost') {
      setRefreshNote('Bạn không còn quyền xem danh sách giao việc của nhóm này.')
    }
  }

  return (
    <GroupDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Giao lại công việc"
      description={
        target?.task?.title
          ? `Chọn thành viên mới cho "${target.task.title}".`
          : 'Chọn thành viên mới cho công việc này.'
      }
      focusFallback={focusFallback}
    >
      <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        <FormAlert message={formError} />
        {unconfirmed && (
          <div
            role="alert"
            className="space-y-3 rounded-md border border-border bg-muted p-4 text-sm text-foreground"
          >
            <p>
              Chưa xác nhận được kết quả từ máy chủ. Hãy tải lại danh sách để kiểm tra trước khi gửi
              lại.
            </p>
            {refreshNote && <p className="text-destructive">{refreshNote}</p>}
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={refreshing || submitting || pendingWrite}
              onClick={() => void handleRefresh()}
            >
              <RefreshCw aria-hidden="true" />
              {refreshing ? 'Đang tải lại…' : 'Tải lại danh sách'}
            </Button>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="reassign-assignee">Người nhận</Label>
          <select
            id="reassign-assignee"
            value={assignee}
            aria-invalid={assigneeError ? true : undefined}
            aria-describedby={assigneeError ? 'reassign-assignee-error' : undefined}
            onChange={(event) => setAssignee(event.target.value)}
            className={cn(
              'h-11 w-full rounded-md border border-muted-foreground/70 bg-background px-3 text-sm outline-none',
              'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring',
              'aria-invalid:border-destructive',
            )}
          >
            <option value="">Chọn thành viên</option>
            {candidates.map((member) => {
              const name = memberName(member, 'Thành viên')
              const label = member.userId === myUserId ? `${name} (bạn)` : name
              return (
                <option key={member.userId} value={member.userId}>
                  {label}
                </option>
              )
            })}
          </select>
          {assigneeError && (
            <p id="reassign-assignee-error" className="text-sm text-destructive">
              {assigneeError}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <FormField
            id="reassign-remaining-minutes"
            label="Thời lượng còn lại (phút, tùy chọn)"
            type="number"
            min={1}
            step={1}
            value={remaining}
            onChange={(event) => {
              setRemaining(event.target.value)
              if (remainingError) setRemainingError(undefined)
            }}
            error={remainingError}
          />
          <p className="text-xs text-muted-foreground">
            Để trống nếu không cần đặt lại thời lượng; có thể chỉnh sửa hoặc xóa trống theo phản hồi
            từ máy chủ.
          </p>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={submitting}
            onClick={() => handleOpenChange(false)}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            className="h-11"
            disabled={submitting || pendingWrite || refreshing || listPending}
          >
            <Send aria-hidden="true" />
            {submitting ? 'Đang giao lại…' : 'Giao lại'}
          </Button>
        </div>
      </form>
    </GroupDialog>
  )
}
