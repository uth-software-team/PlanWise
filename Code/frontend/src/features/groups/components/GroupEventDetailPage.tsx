import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation()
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
        <PageHeader
          eyebrow={t('groupEventDetailPage.khongGianCongTac')}
          title={t('groupEventDetailPage.suKienNhom')}
        />
        <div className="mt-6 rounded-xl border border-border bg-card p-6 text-sm text-foreground">
          {t('groupEventDetailPage.khongTimThaySuKien')}
          <div className="mt-4">
            <Button asChild variant="outline">
              <Link to="/groups/events">{t('groupEventDetailPage.veDanhSachLichChung')}</Link>
            </Button>
          </div>
        </div>
      </section>
    )
  }

  if (state.status === 'forbidden') {
    return (
      <section aria-labelledby="page-title" className="mx-auto w-full max-w-4xl">
        <PageHeader
          eyebrow={t('groupEventDetailPage.khongGianCongTac')}
          title={t('groupEventDetailPage.suKienNhom')}
        />
        <div
          role="alert"
          className="mt-6 rounded-xl border border-destructive-border bg-destructive-soft p-6 text-sm text-destructive-soft-foreground"
        >
          {t('groupEventDetailPage.banKhongCoQuyenXem')}
          <div className="mt-4">
            <Button asChild variant="outline">
              <Link to="/groups">{t('groupEventDetailPage.veDanhSachNhom')}</Link>
            </Button>
          </div>
        </div>
      </section>
    )
  }

  if (state.status === 'idle' || state.status === 'loading') {
    return (
      <section aria-labelledby="page-title" aria-busy="true" className="mx-auto w-full max-w-4xl">
        <PageHeader
          eyebrow={t('groupEventDetailPage.khongGianCongTac')}
          title={t('groupEventDetailPage.suKienNhom')}
        />
        <p className="mt-6 rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {t('groupEventDetailPage.dangTaiChiTietSu')}
        </p>
      </section>
    )
  }

  if (state.status === 'error' || !state.event) {
    return (
      <section aria-labelledby="page-title" className="mx-auto w-full max-w-4xl">
        <PageHeader
          eyebrow={t('groupEventDetailPage.khongGianCongTac')}
          title={t('groupEventDetailPage.suKienNhom')}
        />
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-destructive-border bg-destructive-soft p-6 text-sm text-destructive-soft-foreground"
        >
          <span>{t('groupEventDetailPage.khongTaiDuocChiTiet')}</span>
          <Button type="button" variant="outline" onClick={reloadGroupEventDetail}>
            <RefreshCw aria-hidden="true" className="size-4" />
            {t('groupEventDetailPage.thuLai')}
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
          {t('groupEventDetailPage.lichChungCuaToi')}
        </Link>
        {event.groupId !== undefined && (
          <Link
            to={`/groups/${event.groupId}`}
            className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {t('groupEventDetailPage.xemNhom')}
          </Link>
        )}
      </div>

      <PageHeader
        className="mt-2"
        eyebrow={t('groupEventDetailPage.suKienChung')}
        title={event.title ?? t('groupEventDetailPage.suKienNhom')}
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
                {t('common.join')}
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
                {t('groupEventDetailPage.tuChoi')}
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
                {t('groupEventDetailPage.huySuKien')}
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
            {event.status ? EVENT_STATUS_LABEL[event.status] : t('groupEventDetailPage.daLenLich')}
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
              {t('groupEventDetailPage.phanHoiCuaBanEventmyresponse', {
                eventMyResponse: INVITEE_RESPONSE_LABEL[event.myResponse],
              })}
            </Badge>
          )}
        </div>

        {event.contentVisible ? (
          <div className="space-y-3 border-t border-border pt-4">
            {event.description && (
              <div>
                <h2 className="text-sm font-medium text-muted-foreground">
                  {t('groupEventDetailPage.moTa')}
                </h2>
                <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">
                  {event.description}
                </p>
              </div>
            )}
            {event.url && (
              <div>
                <h2 className="text-sm font-medium text-muted-foreground">
                  {t('groupEventDetailPage.lienKet')}
                </h2>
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
                {t('groupEventDetailPage.khongCoMoTaHoac')}
              </p>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            <Lock aria-hidden="true" className="size-4 shrink-0" />
            {t('groupEventDetailPage.noiDungMoTaVa')}
          </div>
        )}

        {event.canManage && Array.isArray(event.invitees) && (
          <div className="border-t border-border pt-4">
            <h2 className="text-sm font-semibold text-foreground">
              {t('groupEventDetailPage.trangThaiPhanHoiEventinvitees', {
                eventInvitees: event.invitees.length,
              })}
            </h2>
            <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {event.invitees.map((inv, idx) => (
                <li
                  key={inv.userId ?? `inv-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  <span className="font-medium text-foreground">
                    {t('groupEventDetailPage.thanhVienInvuserid', { invUserId: inv.userId })}
                  </span>
                  <Badge
                    variant={
                      inv.response === 'ACCEPTED'
                        ? 'confirmed'
                        : inv.response === 'DECLINED'
                          ? 'danger'
                          : 'neutral'
                    }
                  >
                    {inv.response
                      ? INVITEE_RESPONSE_LABEL[inv.response]
                      : t('groupEventDetailPage.choPhanHoi')}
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
