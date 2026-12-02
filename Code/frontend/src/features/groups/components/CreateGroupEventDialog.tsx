import { useId, useState, type FormEvent } from 'react'
import { AlertTriangle, CalendarPlus, RefreshCw } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError } from '@/lib/apiClient'

import {
  conflictReasonOf,
  createGroupEvent,
  createIdempotencyKey,
  isValidHttpUrl,
  type ExpectedParticipant,
  type GroupEventDetail,
} from '../api/groupEventsApi'
import type { GroupMember } from '../api/groupsApi'
import {
  activeMembersOf,
  formatSlotRange,
  participantStatusLabel,
  participantStatusVariant,
} from '../availability'
import {
  loadMyGroupEventsInGroupPage,
  refreshExactSlotAvailability,
  refreshGroupEventsManage,
} from '../groupEventsStore'
import { memberName } from '../labels'
import { GroupDialog } from './GroupDialog'

export type SelectedCommonSlot = {
  startAt: string
  endAt: string
  inviteeIds: number[]
  expectedAvailability: ExpectedParticipant[]
  label?: string
}

type CreateGroupEventDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  groupId: number
  members: readonly GroupMember[]
  myUserId: number | undefined
  accountZone: string
  initialSlot: SelectedCommonSlot | null
  onCreated?: (event: GroupEventDetail) => void
}

export function CreateGroupEventDialog({
  open,
  onOpenChange,
  groupId,
  members,
  myUserId,
  accountZone,
  initialSlot,
  onCreated,
}: CreateGroupEventDialogProps) {
  const titleId = useId()
  const descId = useId()
  const urlId = useId()

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [url, setUrl] = useState('')
  const [inviteeIds, setInviteeIds] = useState<number[]>(() => initialSlot?.inviteeIds ?? [])
  const [expectedAvailability, setExpectedAvailability] = useState<ExpectedParticipant[]>(
    () => initialSlot?.expectedAvailability ?? [],
  )
  const [availabilityStale, setAvailabilityStale] = useState(false)
  const [checkingAvailability, setCheckingAvailability] = useState(false)
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey())
  const [needsConfirmPartial, setNeedsConfirmPartial] = useState(false)
  const [conflictBanner, setConflictBanner] = useState<string | null>(null)
  const [keyReusedError, setKeyReusedError] = useState(false)
  const [networkError, setNetworkError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  if (!initialSlot) return null

  const activeMembers = activeMembersOf(members)
  const formatted = formatSlotRange(initialSlot.startAt, initialSlot.endAt, accountZone)

  function nameOf(userId: number): string {
    const member = members.find((m) => m.userId === userId)
    const name = memberName(member, 'Thành viên')
    return userId === myUserId ? `${name} (bạn)` : name
  }

  function toggleInvitee(userId: number) {
    if (submitting || checkingAvailability) return
    const next = inviteeIds.includes(userId)
      ? inviteeIds.filter((id) => id !== userId)
      : activeMembers
          .map((m) => m.userId as number)
          .filter((id) => id === userId || inviteeIds.includes(id))
    setInviteeIds(next)
    setAvailabilityStale(true)
    setNeedsConfirmPartial(false)
    setConflictBanner(null)
    setFieldErrors((prev) => {
      if (!prev.inviteeIds) return prev
      const copy = { ...prev }
      delete copy.inviteeIds
      return copy
    })
  }

  async function handleRecheckAvailability() {
    if (!initialSlot || inviteeIds.length === 0 || checkingAvailability) return
    setCheckingAvailability(true)
    setConflictBanner(null)
    setNetworkError(null)
    try {
      const fresh = await refreshExactSlotAvailability(
        groupId,
        initialSlot.startAt,
        initialSlot.endAt,
        inviteeIds,
        accountZone,
      )
      if (!fresh) {
        setConflictBanner('Không thể xác minh trạng thái rảnh cho khung giờ này. Vui lòng thử lại.')
        return
      }
      setExpectedAvailability(fresh)
      setAvailabilityStale(false)
      setNeedsConfirmPartial(false)
    } catch {
      setNetworkError('Không kiểm tra được lịch rảnh mới nhất. Vui lòng thử lại.')
    } finally {
      setCheckingAvailability(false)
    }
  }

  async function submitCreate(confirmPartialFlag: boolean) {
    if (!initialSlot || submitting) return
    const errors: Record<string, string> = {}
    if (!title.trim()) errors.title = 'Vui lòng nhập tiêu đề sự kiện.'
    if (inviteeIds.length === 0) errors.inviteeIds = 'Vui lòng chọn ít nhất 1 người tham gia.'
    if (url.trim() && !isValidHttpUrl(url)) {
      errors.url = 'Liên kết phải bắt đầu bằng http:// hoặc https://.'
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      return
    }
    if (availabilityStale) {
      setConflictBanner(
        'Danh sách người tham gia đã thay đổi. Vui lòng kiểm tra lại lịch rảnh trước khi tạo.',
      )
      return
    }

    setFieldErrors({})
    setNetworkError(null)
    setKeyReusedError(false)
    setSubmitting(true)

    try {
      const created = await createGroupEvent(groupId, {
        title: title.trim(),
        description: description.trim() || undefined,
        url: url.trim() || undefined,
        startAt: initialSlot.startAt,
        endAt: initialSlot.endAt,
        inviteeIds,
        expectedAvailability,
        idempotencyKey,
        ...(confirmPartialFlag ? { confirmPartial: true } : {}),
      })
      refreshGroupEventsManage()
      loadMyGroupEventsInGroupPage(0)
      onCreated?.(created)
      onOpenChange(false)
    } catch (error) {
      if (!(error instanceof ApiError)) {
        setNetworkError(
          'Mất kết nối hoặc chưa nhận được phản hồi từ máy chủ. Nhấn «Thử lại» để gửi lại đúng yêu cầu với cùng khóa idempotency.',
        )
        return
      }
      const reason = conflictReasonOf(error.data)
      if (
        error.status === 409 &&
        (reason === 'AVAILABILITY_CHANGED' || reason === 'PARTIAL_NOT_CONFIRMED')
      ) {
        setNeedsConfirmPartial(reason === 'PARTIAL_NOT_CONFIRMED')
        setConflictBanner(
          reason === 'AVAILABILITY_CHANGED'
            ? 'Trạng thái rảnh của thành viên vừa thay đổi. Đã cập nhật trạng thái mới nhất — vui lòng xác nhận lại trước khi tạo.'
            : 'Một số thành viên chưa xác nhận rảnh cho khung giờ này. Vui lòng xác nhận nếu bạn vẫn muốn tạo lịch chung.',
        )
        try {
          const latest = await refreshExactSlotAvailability(
            groupId,
            initialSlot.startAt,
            initialSlot.endAt,
            inviteeIds,
            accountZone,
          )
          if (latest) setExpectedAvailability(latest)
        } catch {
          // Keep current expectedAvailability if refresh fails; user can re-check manually.
        }
        return
      }
      if (error.status === 409 && reason === 'IDEMPOTENCY_KEY_REUSED') {
        setKeyReusedError(true)
        setConflictBanner(
          'Khóa yêu cầu này đã được dùng cho một sự kiện khác. Hệ thống không tự tạo sự kiện mới để tránh trùng lặp.',
        )
        return
      }
      if (error.status === 400) {
        setFieldErrors(error.fieldErrors)
        setConflictBanner(error.message || 'Thông tin sự kiện không hợp lệ.')
        return
      }
      setConflictBanner(error.message || `Không tạo được sự kiện (${error.status}).`)
    } finally {
      setSubmitting(false)
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault()
    void submitCreate(needsConfirmPartial)
  }

  return (
    <GroupDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!submitting) onOpenChange(nextOpen)
      }}
      title="Tạo lịch chung"
      description={`${formatted.fullLabel} (${accountZone})${initialSlot.label ? ` · ${initialSlot.label}` : ''}`}
    >
      <form onSubmit={handleFormSubmit} noValidate className="space-y-4">
        <div>
          <label htmlFor={titleId} className="block text-sm font-medium text-foreground">
            Tiêu đề <span className="text-destructive">*</span>
          </label>
          <Input
            id={titleId}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ví dụ: Họp đồng bộ sprint tuần"
            aria-invalid={Boolean(fieldErrors.title)}
            className="mt-1.5"
          />
          {fieldErrors.title && (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {fieldErrors.title}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={descId} className="block text-sm font-medium text-foreground">
            Mô tả (tùy chọn)
          </label>
          <textarea
            id={descId}
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Nội dung trao đổi, ghi chú chuẩn bị…"
            className="mt-1.5 w-full rounded-md border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground hover:border-foreground/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
        </div>

        <div>
          <label htmlFor={urlId} className="block text-sm font-medium text-foreground">
            Liên kết họp (HTTP/HTTPS, tùy chọn)
          </label>
          <Input
            id={urlId}
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://meet.google.com/..."
            aria-invalid={Boolean(fieldErrors.url)}
            className="mt-1.5"
          />
          {fieldErrors.url && (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {fieldErrors.url}
            </p>
          )}
        </div>

        <div className="rounded-lg border border-border bg-muted/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-foreground">
              Người được mời ({inviteeIds.length}/{activeMembers.length})
            </span>
            {availabilityStale && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={checkingAvailability || inviteeIds.length === 0}
                onClick={() => void handleRecheckAvailability()}
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
                {checkingAvailability ? 'Đang kiểm tra…' : 'Kiểm tra lại lịch rảnh'}
              </Button>
            )}
          </div>

          <ul className="mt-2 grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
            {activeMembers.map((member) => {
              const uid = member.userId as number
              const checked = inviteeIds.includes(uid)
              const avail = expectedAvailability.find((p) => p.userId === uid)
              return (
                <li key={uid}>
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs">
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={submitting || checkingAvailability}
                        onChange={() => toggleInvitee(uid)}
                        className="size-3.5 accent-primary"
                      />
                      <span className="truncate font-medium text-foreground">{nameOf(uid)}</span>
                    </span>
                    {!availabilityStale && avail && (
                      <Badge variant={participantStatusVariant(avail.status)}>
                        {participantStatusLabel(avail.status)}
                      </Badge>
                    )}
                  </label>
                </li>
              )
            })}
          </ul>
          {fieldErrors.inviteeIds && (
            <p role="alert" className="mt-1.5 text-xs text-destructive">
              {fieldErrors.inviteeIds}
            </p>
          )}
        </div>

        {conflictBanner && (
          <div
            role="alert"
            className="rounded-md border border-warning-border bg-warning-soft p-3 text-xs text-warning-soft-foreground"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <div className="space-y-2">
                <p>{conflictBanner}</p>
                {keyReusedError && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setIdempotencyKey(createIdempotencyKey())
                      setKeyReusedError(false)
                      setConflictBanner(null)
                    }}
                  >
                    Tạo khóa yêu cầu mới
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}

        {networkError && (
          <div
            role="alert"
            className="rounded-md border border-destructive-border bg-destructive-soft p-3 text-xs text-destructive-soft-foreground"
          >
            <p>{networkError}</p>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            Hủy
          </Button>
          {networkError ? (
            <Button
              type="button"
              disabled={submitting || availabilityStale}
              onClick={() => void submitCreate(needsConfirmPartial)}
            >
              <RefreshCw aria-hidden="true" className="size-4" />
              Thử lại (giữ nguyên khóa)
            </Button>
          ) : (
            <Button
              type="submit"
              disabled={submitting || checkingAvailability || availabilityStale || keyReusedError}
            >
              <CalendarPlus aria-hidden="true" className="size-4" />
              {submitting
                ? 'Đang tạo…'
                : needsConfirmPartial
                  ? 'Xác nhận tạo lịch với trạng thái mới'
                  : 'Tạo lịch chung'}
            </Button>
          )}
        </div>
      </form>
    </GroupDialog>
  )
}
