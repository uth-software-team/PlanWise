import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, ChevronLeft, ChevronRight, RefreshCw, XCircle } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'

import { EVENT_STATUS_LABEL, INVITEE_RESPONSE_LABEL } from '../api/groupEventsApi'
import type { GroupMember } from '../api/groupsApi'
import { formatSlotRange, resolveTimeZone } from '../availability'
import {
  cancelEventInManage,
  openGroupEventsManage,
  refreshGroupEventsManage,
  useGroupEventsManage,
} from '../groupEventsStore'
import { memberName } from '../labels'

type ManagePanelProps = {
  groupId: number
  members: readonly GroupMember[]
  myUserId: number | undefined
}

/** Leader-only list of shared group events on Group Detail (never shows description or url). */
export function GroupEventsManagePanel({ groupId, members, myUserId }: ManagePanelProps) {
  const { t } = useTranslation()
  const state = useGroupEventsManage()
  const current = useCurrentUser()
  const accountZone = resolveTimeZone(
    current.status === 'ready' ? current.user.timezone : undefined,
  )
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => openGroupEventsManage(groupId), [groupId])

  if (state.status === 'forbidden') return null

  function nameOf(userId: number | undefined): string {
    const member = members.find((m) => m.userId === userId)
    const name = memberName(member, t('groupEventsManagePanel.thanhVien'))
    return userId !== undefined && userId === myUserId
      ? t('groupEventsManagePanel.nameBan', { name })
      : name
  }

  async function handleCancel(eventId: number) {
    setActionError(null)
    const result = await cancelEventInManage(eventId)
    if (result.status === 'error') {
      setActionError(result.message)
    }
  }

  return (
    <section
      aria-labelledby="group-events-manage-heading"
      className="mt-6 rounded-xl border border-border bg-card p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="group-events-manage-heading" className="text-lg font-semibold text-foreground">
            {t('groupEventsManagePanel.suKienChungCuaNhom')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('groupEventsManagePanel.quanLyCacLichChung')}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={state.status === 'loading'}
          onClick={() => refreshGroupEventsManage(state.page)}
        >
          <RefreshCw aria-hidden="true" className="size-4" />
          {t('groupEventsManagePanel.taiLai')}
        </Button>
      </div>

      {actionError && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
        >
          {actionError}
        </div>
      )}

      {state.status === 'loading' && state.items.length === 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          {t('groupEventsManagePanel.dangTaiDanhSachSu')}
        </p>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
        >
          {t('groupEventsManagePanel.khongTaiDuocDanhSach')}
        </div>
      )}

      {state.status === 'ready' && state.items.length === 0 && (
        <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {t('groupEventsManagePanel.nhomChuaCoSuKien')}
        </p>
      )}

      {state.items.length > 0 && (
        <ul className="mt-4 space-y-3">
          {state.items.map((item) => {
            const eventId = item.id
            const formatted = formatSlotRange(item.startAt, item.endAt, accountZone)
            const busy = eventId !== undefined && state.busyIds.includes(eventId)
            const isCancelled = item.status === 'CANCELLED'
            const invitees = item.invitees ?? []
            const acceptedCount = invitees.filter((i) => i.response === 'ACCEPTED').length

            return (
              <li
                key={eventId ?? item.title}
                className="rounded-lg border border-border bg-background p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Calendar aria-hidden="true" className="size-4 text-primary" />
                      {eventId !== undefined ? (
                        <Link
                          to={`/groups/events/${eventId}`}
                          className="font-semibold text-foreground hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          {item.title ?? t('groupEventsManagePanel.suKienNhom')}
                        </Link>
                      ) : (
                        <span className="font-semibold text-foreground">
                          {item.title ?? t('groupEventsManagePanel.suKienNhom')}
                        </span>
                      )}
                      <Badge variant={isCancelled ? 'danger' : 'confirmed'}>
                        {item.status
                          ? EVENT_STATUS_LABEL[item.status]
                          : t('groupEventsManagePanel.daLenLich')}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {t(
                        'groupEventsManagePanel.formattedfulllabelAccountzoneAcceptedcountInviteesDa',
                        {
                          formattedFullLabel: formatted.fullLabel,
                          accountZone,
                          acceptedCount,
                          invitees: invitees.length,
                        },
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {eventId !== undefined && (
                      <Button asChild variant="outline" size="sm">
                        <Link to={`/groups/events/${eventId}`}>
                          {t('groupEventsManagePanel.xemChiTiet')}
                        </Link>
                      </Button>
                    )}
                    {!isCancelled && eventId !== undefined && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleCancel(eventId)}
                        className="text-destructive hover:text-destructive"
                      >
                        <XCircle aria-hidden="true" className="size-4" />
                        {busy
                          ? t('groupEventsManagePanel.dangHuy')
                          : t('groupEventsManagePanel.huySuKien')}
                      </Button>
                    )}
                  </div>
                </div>

                {invitees.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {invitees.map((inv, idx) => (
                      <Badge key={inv.userId ?? `inv-${idx}`} variant="neutral">
                        {nameOf(inv.userId)}:{' '}
                        {inv.response
                          ? INVITEE_RESPONSE_LABEL[inv.response]
                          : t('groupEventsManagePanel.choPhanHoi')}
                      </Badge>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {state.totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={state.page <= 0 || state.status === 'loading'}
            onClick={() => refreshGroupEventsManage(state.page - 1)}
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
            {t('groupEventsManagePanel.trangTruoc')}
          </Button>
          <span className="text-muted-foreground">
            {t('common.pageOf', { page: state.page + 1, total: state.totalPages })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={state.page + 1 >= state.totalPages || state.status === 'loading'}
            onClick={() => refreshGroupEventsManage(state.page + 1)}
          >
            {t('common.nextPage')}
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      )}
    </section>
  )
}
