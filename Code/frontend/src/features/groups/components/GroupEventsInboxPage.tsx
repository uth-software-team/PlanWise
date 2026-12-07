import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation()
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
      aria-label={embedded ? t('groupEventsInboxPage.suKienNhomCuaToi') : undefined}
      className={embedded ? 'w-full' : 'mx-auto w-full max-w-6xl'}
    >
      {!embedded && (
        <>
          <Link
            to="/groups"
            className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
            {t('groupEventsInboxPage.tatCaNhom')}
          </Link>

          <PageHeader
            className="mt-2"
            eyebrow={t('groupEventsInboxPage.khongGianCongTac')}
            title={t('groupEventsInboxPage.lichChungCuaToi')}
            description={t('groupEventsInboxPage.phanHoiLoiMoiTham')}
            actions={
              <Button
                type="button"
                variant="outline"
                className="h-11"
                disabled={state.status === 'loading'}
                onClick={() => loadGroupEventInboxPage(state.page)}
              >
                <RefreshCw aria-hidden="true" />
                {t('groupEventsInboxPage.taiLai')}
              </Button>
            }
          />
        </>
      )}

      {embedded && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {t('groupEventsInboxPage.phanHoiLoiMoiTham')}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={state.status === 'loading'}
            onClick={() => loadGroupEventInboxPage(state.page)}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            {t('groupEventsInboxPage.taiLai')}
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
          {t('groupEventsInboxPage.dangTaiDanhSachLich')}
        </p>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-6 rounded-xl border border-destructive-border bg-destructive-soft p-6 text-sm text-destructive-soft-foreground"
        >
          {t('groupEventsInboxPage.khongTaiDuocDanhSach')}
        </div>
      )}

      {state.status === 'ready' && state.items.length === 0 && (
        <p className="mt-6 rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {t('groupEventsInboxPage.banChuaCoLoiMoi')}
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
                          {item.title ?? t('groupEventsInboxPage.suKienNhom')}
                        </Link>
                      ) : (
                        <span className="text-base font-semibold text-foreground">
                          {item.title ?? t('groupEventsInboxPage.suKienNhom')}
                        </span>
                      )}
                      <Badge variant={isCancelled ? 'danger' : 'confirmed'}>
                        {item.status
                          ? EVENT_STATUS_LABEL[item.status]
                          : t('groupEventsInboxPage.daLenLich')}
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
                        <Link to={`/groups/events/${eventId}`}>
                          {t('groupEventsInboxPage.chiTiet')}
                        </Link>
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
                        {t('common.join')}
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
                        {t('groupEventsInboxPage.tuChoi')}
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
            {t('groupEventsInboxPage.trangTruoc')}
          </Button>
          <span className="text-muted-foreground">
            {t('common.pageOf', { page: state.page + 1, total: state.totalPages })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={state.page + 1 >= state.totalPages || state.status === 'loading'}
            onClick={() => loadGroupEventInboxPage(state.page + 1)}
          >
            {t('common.nextPage')}
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      )}
    </section>
  )
}
