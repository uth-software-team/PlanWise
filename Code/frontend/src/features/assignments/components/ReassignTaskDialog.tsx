import { networkMessage } from '@/i18n/messages'
import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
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

function reassignErrorText(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  switch (error.code) {
    case 'INVALID_INPUT':
      return error.message
        ? i18n.t('reassignTaskDialog.khongGiaoLaiDuocViec', { errorMessage: error.message })
        : i18n.t('reassignTaskDialog.khongGiaoLaiDuocViec2')
    case 'FORBIDDEN':
      return i18n.t('reassignTaskDialog.banKhongConLaTruong')
    case 'RESOURCE_NOT_FOUND':
      return i18n.t('reassignTaskDialog.khongTimThayCongViec')
    case 'ASSIGNMENT_ALREADY_ACTIVE':
      return i18n.t('reassignTaskDialog.congViecNayDangCo')
    case 'DATA_CONFLICT':
      return i18n.t('reassignTaskDialog.trangThaiCongViecVua')
    default:
      return i18n.t('reassignTaskDialog.khongGiaoLaiDuocViec3', { errorStatus: error.status })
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
  const { t } = useTranslation()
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
          ? t('reassignTaskDialog.banKhongCoQuyenXem')
          : error instanceof ApiError && error.status === 404
            ? t('reassignTaskDialog.khongTimThayCongViec2')
            : t('reassignTaskDialog.khongTaiDuocYeuCau')
      setReqState({ status: 'error', message })
    }
  }, [open, groupId, taskId, t])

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
      setAssigneeError(t('reassignTaskDialog.chonNguoiNhanViec'))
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
      setFormError(t('reassignTaskDialog.dangTaiLaiDanhSach'))
    } else if (result.status === 'locked') {
      setFormError(t('reassignTaskDialog.quyenCuaBanDangDuoc'))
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
      setRefreshNote(t('reassignTaskDialog.quyenCuaBanDangDuoc'))
    } else if (result === 'error') {
      setRefreshNote(t('reassignTaskDialog.chuaTaiLaiDuocDanh'))
    } else if (result === 'lost') {
      setRefreshNote(t('reassignTaskDialog.banKhongConQuyenXem'))
    }
  }

  const requireRemaining = reqState.status === 'ready' && reqState.reassign.required

  return (
    <GroupDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('reassignTaskDialog.giaoLaiCongViec')}
      description={
        target?.task?.title
          ? t('reassignTaskDialog.chonThanhVienMoiCho', { taskTitle: target.task.title })
          : t('reassignTaskDialog.chonThanhVienMoiCho2')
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
            <p>{t('reassignTaskDialog.chuaXacNhanDuocKet')}</p>
            {refreshNote && <p className="text-destructive">{refreshNote}</p>}
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={refreshing || submitting || pendingWrite}
              onClick={() => void handleRefresh()}
            >
              <RefreshCw aria-hidden="true" />
              {refreshing
                ? t('reassignTaskDialog.dangTaiLai')
                : t('reassignTaskDialog.taiLaiDanhSach')}
            </Button>
          </div>
        )}

        <MemberCombobox
          id="reassign-assignee"
          label={t('reassignTaskDialog.nguoiNhan')}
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
            {t('reassignTaskDialog.dangKiemTraDieuKien')}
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
              {t('reassignTaskDialog.thuLai')}
            </Button>
          </div>
        )}

        {requireRemaining && (
          <div className="space-y-1.5">
            <FormField
              id="reassign-remaining-minutes"
              label={t('reassignTaskDialog.thoiLuongConLaiPhut')}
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
              {t('reassignTaskDialog.congViecDaCoTien', {
                reassignRemainingMinutesMin: reqState.reassign.remainingMinutesMin,
              })}{' '}
              {t('reassignTaskDialog.reassignremainingminutesmaxPhut', {
                reassignRemainingMinutesMax: reqState.reassign.remainingMinutesMax,
              })}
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
            {t('reassignTaskDialog.huy')}
          </Button>
          <Button
            type="submit"
            className="h-11"
            disabled={
              submitting || pendingWrite || refreshing || listPending || reqState.status !== 'ready'
            }
          >
            <Send aria-hidden="true" />
            {submitting ? t('reassignTaskDialog.dangGiaoLai') : t('reassignTaskDialog.giaoLai')}
          </Button>
        </div>
      </form>
    </GroupDialog>
  )
}
