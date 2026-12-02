import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { RefreshCw, Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { FormAlert, FormField } from '@/features/auth/components/FormField'
import type { GroupMember } from '@/features/groups/api/groupsApi'
import {
  getGroupTask,
  type GroupTaskReassignRequirement,
} from '@/features/groups/api/groupTasksApi'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { ApiError } from '@/lib/apiClient'
import { getToken } from '@/lib/auth-token'

import { assignableMembers, parseRemainingMinutes, type Assignment } from '../api/assignmentsApi'
import {
  reassignAssignment,
  refreshAssignments,
  type RefreshResult,
} from '../groupAssignmentsStore'
import { MemberCombobox } from './MemberCombobox'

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

type RequirementState =
  | { status: 'loading' }
  | { status: 'ready'; reassign: GroupTaskReassignRequirement }
  | { status: 'error'; message: string }

type ReassignTaskDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  groupId: number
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
 * Loads `GroupTaskDetailResponse.reassign` from `GET /v1/groups/{groupId}/tasks/{taskId}`:
 * - When `required`, displays and validates `[remainingMinutesMin, remainingMinutesMax]`.
 * - Otherwise omits `remainingMinutes` from the request.
 * On a state change (409/404/400), reloads the requirement while preserving the selected recipient.
 */
export function ReassignTaskDialog({
  open,
  onOpenChange,
  groupId,
  target,
  members,
  myUserId,
  pendingWrite,
  listPending,
  onReassigned,
  focusFallback,
}: ReassignTaskDialogProps) {
  const [assigneeId, setAssigneeId] = useState<number | null>(null)
  const [remaining, setRemaining] = useState('')
  const [assigneeError, setAssigneeError] = useState<string | undefined>()
  const [remainingError, setRemainingError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | null>(null)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [reqState, setReqState] = useState<RequirementState>({ status: 'loading' })
  const submittingRef = useRef(false)
  const loadSeqRef = useRef(0)

  const candidates = assignableMembers(members)
  const taskId = target?.task?.taskId

  const loadRequirement = useCallback(async () => {
    if (!open || !taskId) return
    const seq = ++loadSeqRef.current
    const sentToken = getToken()
    setReqState({ status: 'loading' })
    try {
      const detail = await getGroupTask(groupId, taskId)
      if (seq !== loadSeqRef.current || getToken() !== sentToken) return
      const reassign = detail.reassign ?? {
        required: false,
        remainingMinutesMin: 1,
        remainingMinutesMax: detail.estimatedDurationMinutes,
      }
      setReqState({ status: 'ready', reassign })
      if (!reassign.required) {
        setRemaining('')
        setRemainingError(undefined)
      }
    } catch (error) {
      if (seq !== loadSeqRef.current || getToken() !== sentToken) return
      const message =
        error instanceof ApiError && error.status === 403
          ? 'Bạn không có quyền xem yêu cầu giao lại của công việc này.'
          : error instanceof ApiError && error.status === 404
            ? 'Không tìm thấy công việc trong nhóm.'
            : 'Không tải được yêu cầu thời lượng còn lại. Vui lòng thử lại.'
      setReqState({ status: 'error', message })
    }
  }, [open, groupId, taskId])

  useEffect(() => {
    if (open && taskId) {
      void Promise.resolve().then(() => loadRequirement())
    } else {
      loadSeqRef.current += 1
    }
  }, [open, taskId, loadRequirement])

  function resetForm() {
    setAssigneeId(null)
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
    if (
      submittingRef.current ||
      refreshing ||
      listPending ||
      !taskId ||
      reqState.status !== 'ready'
    ) {
      return
    }
    setFormError(null)
    setRefreshNote(null)
    setAssigneeError(undefined)
    setRemainingError(undefined)

    if (assigneeId === null || !candidates.some((member) => member.userId === assigneeId)) {
      setAssigneeError('Chọn người nhận việc.')
      return
    }

    let remainingMinutes: number | undefined
    if (reqState.reassign.required) {
      const parsed = parseRemainingMinutes(remaining, {
        min: reqState.reassign.remainingMinutesMin,
        max: reqState.reassign.remainingMinutesMax,
      })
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
      // Reload reassign requirement on state change while preserving the selected recipient.
      if (
        result.error instanceof ApiError &&
        (result.error.status === 409 || result.error.status === 400 || result.error.status === 404)
      ) {
        void loadRequirement()
      }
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

  const requireRemaining = reqState.status === 'ready' && reqState.reassign.required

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

        <MemberCombobox
          id="reassign-assignee"
          label="Người nhận"
          members={members}
          myUserId={myUserId}
          selectedUserId={assigneeId}
          onSelect={(nextId) => {
            setAssigneeId(nextId)
            if (assigneeError) setAssigneeError(undefined)
          }}
          error={assigneeError}
          disabled={submitting}
        />

        {reqState.status === 'loading' && (
          <p role="status" className="text-sm text-muted-foreground">
            Đang kiểm tra điều kiện giao lại…
          </p>
        )}

        {reqState.status === 'error' && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
          >
            <span>{reqState.message}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadRequirement()}
            >
              Thử lại
            </Button>
          </div>
        )}

        {requireRemaining && (
          <div className="space-y-1.5">
            <FormField
              id="reassign-remaining-minutes"
              label="Thời lượng còn lại (phút)"
              type="number"
              min={reqState.reassign.remainingMinutesMin}
              max={reqState.reassign.remainingMinutesMax}
              step={1}
              value={remaining}
              onChange={(event) => {
                setRemaining(event.target.value)
                if (remainingError) setRemainingError(undefined)
              }}
              error={remainingError}
            />
            <p className="text-xs text-muted-foreground">
              Công việc đã có tiến độ trước đó. Nhập từ {reqState.reassign.remainingMinutesMin} đến{' '}
              {reqState.reassign.remainingMinutesMax} phút.
            </p>
          </div>
        )}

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
            disabled={
              submitting || pendingWrite || refreshing || listPending || reqState.status !== 'ready'
            }
          >
            <Send aria-hidden="true" />
            {submitting ? 'Đang giao lại…' : 'Giao lại'}
          </Button>
        </div>
      </form>
    </GroupDialog>
  )
}
