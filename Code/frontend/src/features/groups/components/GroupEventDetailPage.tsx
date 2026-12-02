import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Calendar,
  Check,
  ChevronLeft,
  ExternalLink,
  Lock,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'

import { EVENT_STATUS_LABEL, INVITEE_RESPONSE_LABEL } from '../api/groupEventsApi'
import { formatSlotRange, resolveTimeZone } from '../availability'
import {
  cancelOnDetail,
  openGroupEventDetail,
  reloadGroupEventDetail,
  respondOnDetail,
  useGroupEventDetail,
} from '../groupEventsStore'

function parseEventId(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/** Detail page for a shared group event (/groups/events/:eventId). Respects canManage & contentVisible. */
export function GroupEventDetailPage() {
  const eventId = parseEventId(useParams().eventId)
  const state = useGroupEventDetail()
  const current = useCurrentUser()
  const accountZone = resolveTimeZone(
    current.status === 'ready' ? current.user.timezone : undefined,
  )

  useEffect(() => {
    if (eventId === null) return
    return openGroupEventDetail(eventId)
  }, [eventId])

  if (eventId === null || state.status === 'not-found') {
    return (
      <section aria-labelledby="page-title" className="mx-auto w-full max-w-4xl">
        <PageHeader eyebrow="Không gian cộng tác" title="Sự kiện nhóm" />
        <div className="mt-6 rounded-xl border border-border bg-card p-6 text-sm text-foreground">
          Không tìm thấy sự kiện hoặc sự kiện không còn khả dụng.
          <div className="mt-4">
            <Button asChild variant="outline">
              <Link to="/groups/events">Về danh sách lịch chung</Link>
            </Button>
          </div>
        </div>
      </section>
    )
  }

  if (state.status === 'forbidden') {
    return (
      <section aria-labelledby="page-title" className="mx-auto w-full max-w-4xl">
        <PageHeader eyebrow="Không gian cộng tác" title="Sự kiện nhóm" />
        <div
          role="alert"
          className="mt-6 rounded-xl border border-destructive-border bg-destructive-soft p-6 text-sm text-destructive-soft-foreground"
        >
          Bạn không có quyền xem sự kiện này.
          <div className="mt-4">
            <Button asChild variant="outline">
              <Link to="/groups">Về danh sách nhóm</Link>
            </Button>
          </div>
        </div>
      </section>
    )
  }

  if (state.status === 'idle' || state.status === 'loading') {
    return (
      <section aria-labelledby="page-title" aria-busy="true" className="mx-auto w-full max-w-4xl">
        <PageHeader eyebrow="Không gian cộng tác" title="Sự kiện nhóm" />
        <p className="mt-6 rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Đang tải chi tiết sự kiện…
        </p>
      </section>
    )
  }

  if (state.status === 'error' || !state.event) {
    return (
      <section aria-labelledby="page-title" className="mx-auto w-full max-w-4xl">
        <PageHeader eyebrow="Không gian cộng tác" title="Sự kiện nhóm" />
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-destructive-border bg-destructive-soft p-6 text-sm text-destructive-soft-foreground"
        >
          <span>Không tải được chi tiết sự kiện.</span>
          <Button type="button" variant="outline" onClick={reloadGroupEventDetail}>
            <RefreshCw aria-hidden="true" className="size-4" />
            Thử lại
          </Button>
        </div>
      </section>
    )
  }

  const event = state.event
  const formatted = formatSlotRange(event.startAt, event.endAt, accountZone)
  const isCancelled = event.status === 'CANCELLED'
  const canRespond =
    !isCancelled && event.myResponse !== undefined && event.myResponse !== 'WITHDRAWN'

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-4xl">
      <div className="flex flex-wrap items-center gap-4">
        <Link
          to="/groups/events"
          className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          Lịch chung của tôi
        </Link>
        {event.groupId !== undefined && (
          <Link
            to={`/groups/${event.groupId}`}
            className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Xem nhóm
          </Link>
        )}
      </div>

      <PageHeader
        className="mt-2"
        eyebrow="Sự kiện chung"
        title={event.title ?? 'Sự kiện nhóm'}
        description={`${formatted.fullLabel} (${accountZone})`}
        actions={
          <div className="flex flex-wrap gap-2">
            {canRespond && event.myResponse !== 'ACCEPTED' && (
              <Button
                type="button"
                disabled={state.busy}
                onClick={() => void respondOnDetail('ACCEPT')}
              >
                <Check aria-hidden="true" className="size-4" />
                Tham gia
              </Button>
            )}
            {canRespond && event.myResponse !== 'DECLINED' && (
              <Button
                type="button"
                variant="outline"
                disabled={state.busy}
                onClick={() => void respondOnDetail('DECLINE')}
              >
                <X aria-hidden="true" className="size-4" />
                Từ chối
              </Button>
            )}
            {event.canManage && !isCancelled && (
              <Button
                type="button"
                variant="outline"
                disabled={state.busy}
                onClick={() => void cancelOnDetail()}
                className="text-destructive hover:text-destructive"
              >
                <XCircle aria-hidden="true" className="size-4" />
                Hủy sự kiện
              </Button>
            )}
          </div>
        }
      />

      {state.actionError && (
        <div
          role="alert"
          className="mt-6 rounded-md border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          {state.actionError}
        </div>
      )}

      <div className="mt-6 space-y-6 rounded-xl border border-border bg-card p-6">
        <div className="flex flex-wrap items-center gap-2">
          <Calendar aria-hidden="true" className="size-4 text-primary" />
          <Badge variant={isCancelled ? 'danger' : 'confirmed'}>
            {event.status ? EVENT_STATUS_LABEL[event.status] : 'Đã lên lịch'}
          </Badge>
          {event.myResponse && (
            <Badge
              variant={
                event.myResponse === 'ACCEPTED'
                  ? 'confirmed'
                  : event.myResponse === 'DECLINED'
                    ? 'danger'
                    : 'proposed'
              }
            >
              Phản hồi của bạn: {INVITEE_RESPONSE_LABEL[event.myResponse]}
            </Badge>
          )}
        </div>

        {event.contentVisible ? (
          <div className="space-y-3 border-t border-border pt-4">
            {event.description && (
              <div>
                <h2 className="text-sm font-medium text-muted-foreground">Mô tả</h2>
                <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">
                  {event.description}
                </p>
              </div>
            )}
            {event.url && (
              <div>
                <h2 className="text-sm font-medium text-muted-foreground">Liên kết</h2>
                <a
                  href={event.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
                >
                  {event.url}
                  <ExternalLink aria-hidden="true" className="size-3.5" />
                </a>
              </div>
            )}
            {!event.description && !event.url && (
              <p className="text-sm text-muted-foreground">
                Không có mô tả hoặc liên kết đính kèm.
              </p>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            <Lock aria-hidden="true" className="size-4 shrink-0" />
            Nội dung mô tả và liên kết chỉ hiển thị cho người tổ chức gốc và thành viên được mời.
          </div>
        )}

        {event.canManage && Array.isArray(event.invitees) && (
          <div className="border-t border-border pt-4">
            <h2 className="text-sm font-semibold text-foreground">
              Trạng thái phản hồi ({event.invitees.length} thành viên được mời)
            </h2>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {event.invitees.map((inv, idx) => (
                <li
                  key={inv.userId ?? `inv-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  <span className="font-medium text-foreground">Thành viên #{inv.userId}</span>
                  <Badge
                    variant={
                      inv.response === 'ACCEPTED'
                        ? 'confirmed'
                        : inv.response === 'DECLINED'
                          ? 'danger'
                          : 'neutral'
                    }
                  >
                    {inv.response ? INVITEE_RESPONSE_LABEL[inv.response] : 'Chờ phản hồi'}
                  </Badge>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
