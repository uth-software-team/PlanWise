import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, Check, ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'

import { EVENT_STATUS_LABEL, INVITEE_RESPONSE_LABEL } from '../api/groupEventsApi'
import { formatSlotRange, resolveTimeZone } from '../availability'
import {
  loadGroupEventInboxPage,
  openGroupEventInbox,
  respondInInbox,
  useGroupEventInbox,
} from '../groupEventsStore'

/** Invitee's inbox of shared group event invitations (/groups/events, or embedded in /events). */
export function GroupEventsInboxPage({ embedded = false }: { embedded?: boolean }) {
  const state = useGroupEventInbox()
  const current = useCurrentUser()
  const accountZone = resolveTimeZone(
    current.status === 'ready' ? current.user.timezone : undefined,
  )
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => openGroupEventInbox(), [])

  async function handleRespond(eventId: number, decision: 'ACCEPT' | 'DECLINE') {
    setActionError(null)
    const res = await respondInInbox(eventId, decision)
    if (res.status === 'error') {
      setActionError(res.message)
    }
  }

  return (
    <section
      aria-labelledby={embedded ? undefined : 'page-title'}
      aria-label={embedded ? 'Sự kiện nhóm của tôi' : undefined}
      className={embedded ? 'w-full' : 'mx-auto w-full max-w-6xl'}
    >
      {!embedded && (
        <>
          <Link
            to="/groups"
            className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
            Tất cả nhóm
          </Link>

          <PageHeader
            className="mt-2"
            eyebrow="Không gian cộng tác"
            title="Lịch chung của tôi"
            description="Phản hồi lời mời tham gia các sự kiện chung từ nhóm của bạn."
            actions={
              <Button
                type="button"
                variant="outline"
                className="h-11"
                disabled={state.status === 'loading'}
                onClick={() => loadGroupEventInboxPage(state.page)}
              >
                <RefreshCw aria-hidden="true" />
                Tải lại
              </Button>
            }
          />
        </>
      )}

      {embedded && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Phản hồi lời mời tham gia các sự kiện chung từ nhóm của bạn.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={state.status === 'loading'}
            onClick={() => loadGroupEventInboxPage(state.page)}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            Tải lại
          </Button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="mt-6 rounded-md border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          {actionError}
        </div>
      )}

      {state.status === 'loading' && state.items.length === 0 && (
        <p className="mt-6 rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Đang tải danh sách lịch chung…
        </p>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-6 rounded-xl border border-destructive-border bg-destructive-soft p-6 text-sm text-destructive-soft-foreground"
        >
          Không tải được danh sách lịch chung. Vui lòng thử lại.
        </div>
      )}

      {state.status === 'ready' && state.items.length === 0 && (
        <p className="mt-6 rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Bạn chưa có lời mời sự kiện chung nào.
        </p>
      )}

      {state.items.length > 0 && (
        <ul className="mt-6 space-y-3">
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
                className="rounded-xl border border-border bg-card p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Calendar aria-hidden="true" className="size-4 text-primary" />
                      {eventId !== undefined ? (
                        <Link
                          to={`/groups/events/${eventId}`}
                          className="text-base font-semibold text-foreground hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          {item.title ?? 'Sự kiện nhóm'}
                        </Link>
                      ) : (
                        <span className="text-base font-semibold text-foreground">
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
                        <Link to={`/groups/events/${eventId}`}>Chi tiết</Link>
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
        <div className="mt-6 flex items-center justify-between text-sm">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={state.page <= 0 || state.status === 'loading'}
            onClick={() => loadGroupEventInboxPage(state.page - 1)}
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
            onClick={() => loadGroupEventInboxPage(state.page + 1)}
          >
            Trang sau
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      )}
    </section>
  )
}
