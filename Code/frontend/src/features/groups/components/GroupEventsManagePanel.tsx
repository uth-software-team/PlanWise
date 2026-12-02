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
    const name = memberName(member, 'Thành viên')
    return userId !== undefined && userId === myUserId ? `${name} (bạn)` : name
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
            Sự kiện chung của nhóm
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Quản lý các lịch chung đã tạo và theo dõi phản hồi của thành viên.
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
          Tải lại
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
        <p className="mt-4 text-sm text-muted-foreground">Đang tải danh sách sự kiện…</p>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
        >
          Không tải được danh sách sự kiện của nhóm.
        </div>
      )}

      {state.status === 'ready' && state.items.length === 0 && (
        <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Nhóm chưa có sự kiện chung nào. Dùng «Tìm giờ chung» ở trên để tạo sự kiện mới.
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
                          {item.title ?? 'Sự kiện nhóm'}
                        </Link>
                      ) : (
                        <span className="font-semibold text-foreground">
                          {item.title ?? 'Sự kiện nhóm'}
                        </span>
                      )}
                      <Badge variant={isCancelled ? 'danger' : 'confirmed'}>
                        {item.status ? EVENT_STATUS_LABEL[item.status] : 'Đã lên lịch'}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {formatted.fullLabel} ({accountZone}) · {acceptedCount}/{invitees.length} đã
                      tham gia
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {eventId !== undefined && (
                      <Button asChild variant="outline" size="sm">
                        <Link to={`/groups/events/${eventId}`}>Xem chi tiết</Link>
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
                        {busy ? 'Đang hủy…' : 'Hủy sự kiện'}
                      </Button>
                    )}
                  </div>
                </div>

                {invitees.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {invitees.map((inv, idx) => (
                      <Badge key={inv.userId ?? `inv-${idx}`} variant="neutral">
                        {nameOf(inv.userId)}:{' '}
                        {inv.response ? INVITEE_RESPONSE_LABEL[inv.response] : 'Chờ phản hồi'}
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
            Trang trước
          </Button>
          <span className="text-muted-foreground">
            Trang {state.page + 1}/{state.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={state.page + 1 >= state.totalPages || state.status === 'loading'}
            onClick={() => refreshGroupEventsManage(state.page + 1)}
          >
            Trang sau
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      )}
    </section>
  )
}
