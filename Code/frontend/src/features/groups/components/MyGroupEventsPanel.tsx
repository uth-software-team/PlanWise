import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, Check, ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'

import { EVENT_STATUS_LABEL, INVITEE_RESPONSE_LABEL } from '../api/groupEventsApi'
import { formatSlotRange, resolveTimeZone } from '../availability'
import {
  loadMyGroupEventsInGroupPage,
  openMyGroupEventsInGroup,
  respondInGroupMyEvents,
  useMyGroupEventsInGroup,
} from '../groupEventsStore'

type MyGroupEventsPanelProps = {
  groupId: number
}

/**
 * Shows the caller's own event invitations within the open group (GET /v1/group-events?groupId=...).
 * Rendered for every member including an invited Leader; description and URL remain in authorized detail.
 */
export function MyGroupEventsPanel({ groupId }: MyGroupEventsPanelProps) {
  const state = useMyGroupEventsInGroup()
  const current = useCurrentUser()
  const accountZone = resolveTimeZone(
    current.status === 'ready' ? current.user.timezone : undefined,
  )
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => openMyGroupEventsInGroup(groupId), [groupId])

  async function handleRespond(eventId: number, decision: 'ACCEPT' | 'DECLINE') {
    setActionError(null)
    const res = await respondInGroupMyEvents(eventId, decision)
    if (res.status === 'error') {
      setActionError(res.message)
    }
  }

  return (
    <section
      aria-labelledby="my-group-events-heading"
      className="mt-6 rounded-xl border border-border bg-card p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="my-group-events-heading" className="text-lg font-semibold text-foreground">
            Sự kiện của tôi trong nhóm
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Các lời mời sự kiện chung dành cho bạn trong nhóm này.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={state.status === 'loading'}
          onClick={() => loadMyGroupEventsInGroupPage(state.page)}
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
        <p className="mt-4 text-sm text-muted-foreground">Đang tải sự kiện của bạn…</p>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
        >
          <span>Không tải được danh sách sự kiện của bạn trong nhóm.</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => loadMyGroupEventsInGroupPage(state.page)}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            Thử lại
          </Button>
        </div>
      )}

      {state.status === 'ready' && state.items.length === 0 && (
        <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Bạn chưa có lời mời sự kiện nào trong nhóm này.
        </p>
      )}

      {state.items.length > 0 && (
        <ul className="mt-4 space-y-3">
          {state.items.map((item) => {
            const eventId = item.id
            const formatted = formatSlotRange(item.startAt, item.endAt, accountZone)
            const busy = eventId !== undefined && state.busyIds.includes(eventId)
            const isCancelled = item.status === 'CANCELLED'
            const canRespond =
              !isCancelled && item.myResponse !== 'WITHDRAWN' && eventId !== undefined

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
                      {item.myResponse && (
                        <Badge
                          variant={
                            item.myResponse === 'ACCEPTED'
                              ? 'confirmed'
                              : item.myResponse === 'DECLINED'
                                ? 'danger'
                                : 'proposed'
                          }
                        >
                          {INVITEE_RESPONSE_LABEL[item.myResponse]}
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {formatted.fullLabel} ({accountZone})
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {eventId !== undefined && (
                      <Button asChild variant="outline" size="sm">
                        <Link to={`/groups/events/${eventId}`}>Xem chi tiết</Link>
                      </Button>
                    )}
                    {canRespond && item.myResponse !== 'ACCEPTED' && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleRespond(eventId, 'ACCEPT')}
                      >
                        <Check aria-hidden="true" className="size-4" />
                        Tham gia
                      </Button>
                    )}
                    {canRespond && item.myResponse !== 'DECLINED' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleRespond(eventId, 'DECLINE')}
                      >
                        <X aria-hidden="true" className="size-4" />
                        Từ chối
                      </Button>
                    )}
                  </div>
                </div>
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
            onClick={() => loadMyGroupEventsInGroupPage(state.page - 1)}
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
            onClick={() => loadMyGroupEventsInGroupPage(state.page + 1)}
          >
            Trang sau
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      )}
    </section>
  )
}
