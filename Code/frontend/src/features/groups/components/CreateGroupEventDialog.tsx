import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation()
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
    const name = memberName(member, t('createGroupEventDialog.thanhVien'))
    return userId === myUserId ? t('createGroupEventDialog.nameBan', { name }) : name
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
        setConflictBanner(t('createGroupEventDialog.khongTheXacMinhTrang'))
        return
      }
      setExpectedAvailability(fresh)
      setAvailabilityStale(false)
      setNeedsConfirmPartial(false)
    } catch {
      setNetworkError(t('createGroupEventDialog.khongKiemTraDuocLich'))
    } finally {
      setCheckingAvailability(false)
    }
  }

  async function submitCreate(confirmPartialFlag: boolean) {
    if (!initialSlot || submitting) return
    const errors: Record<string, string> = {}
    if (!title.trim()) errors.title = t('createGroupEventDialog.vuiLongNhapTieuDe')
    if (inviteeIds.length === 0) errors.inviteeIds = t('createGroupEventDialog.vuiLongChonItNhat')
    if (url.trim() && !isValidHttpUrl(url)) {
      errors.url = t('createGroupEventDialog.lienKetPhaiBatDau')
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      return
    }
    if (availabilityStale) {
      setConflictBanner(t('createGroupEventDialog.danhSachNguoiThamGia'))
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
        setNetworkError(t('createGroupEventDialog.matKetNoiHoacChua'))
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
            ? t('createGroupEventDialog.trangThaiRanhCuaThanh')
            : t('createGroupEventDialog.motSoThanhVienChua'),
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
        setConflictBanner(t('createGroupEventDialog.khoaYeuCauNayDa'))
        return
      }
      if (error.status === 400) {
        setFieldErrors(error.fieldErrors)
        setConflictBanner(error.message || t('createGroupEventDialog.thongTinSuKienKhong'))
        return
      }
      setConflictBanner(
        error.message ||
          t('createGroupEventDialog.khongTaoDuocSuKien', { errorStatus: error.status }),
      )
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
      title={t('createGroupEventDialog.taoLichChung')}
      description={`${formatted.fullLabel} (${accountZone})${initialSlot.label ? ` · ${initialSlot.label}` : ''}`}
    >
      <form onSubmit={handleFormSubmit} noValidate className="space-y-4">
        <div>
          <label htmlFor={titleId} className="block text-sm font-medium text-foreground">
            {t('createGroupEventDialog.tieuDe')} <span className="text-destructive">*</span>
          </label>
          <Input
            id={titleId}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('createGroupEventDialog.viDuHopDongBo')}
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
            {t('createGroupEventDialog.moTaTuyChon')}
          </label>
          <textarea
            id={descId}
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('createGroupEventDialog.noiDungTraoDoiGhi')}
            className="mt-1.5 w-full rounded-md border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground hover:border-foreground/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
        </div>

        <div>
          <label htmlFor={urlId} className="block text-sm font-medium text-foreground">
            {t('createGroupEventDialog.lienKetHopHttpHttps')}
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
              {t('createGroupEventDialog.nguoiDuocMoiInviteeidsActivemembers', {
                inviteeIds: inviteeIds.length,
                activeMembers: activeMembers.length,
              })}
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
                {checkingAvailability
                  ? t('createGroupEventDialog.dangKiemTra')
                  : t('createGroupEventDialog.kiemTraLaiLichRanh')}
              </Button>
            )}
          </div>

          <ul className="mt-2 grid grid-cols-1 max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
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
                    {t('createGroupEventDialog.taoKhoaYeuCauMoi')}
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
            {t('createGroupEventDialog.huy')}
          </Button>
          {networkError ? (
            <Button
              type="button"
              disabled={submitting || availabilityStale}
              onClick={() => void submitCreate(needsConfirmPartial)}
            >
              <RefreshCw aria-hidden="true" className="size-4" />
              {t('createGroupEventDialog.thuLaiGiuNguyenKhoa')}
            </Button>
          ) : (
            <Button
              type="submit"
              disabled={submitting || checkingAvailability || availabilityStale || keyReusedError}
            >
              <CalendarPlus aria-hidden="true" className="size-4" />
              {submitting
                ? t('createGroupEventDialog.dangTao')
                : needsConfirmPartial
                  ? t('createGroupEventDialog.xacNhanTaoLichVoi')
                  : t('createGroupEventDialog.taoLichChung')}
            </Button>
          )}
        </div>
      </form>
    </GroupDialog>
  )
}
