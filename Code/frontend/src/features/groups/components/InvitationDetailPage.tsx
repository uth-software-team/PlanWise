import { useTranslation } from 'react-i18next'
import { useAccountZone } from '@/features/auth/session'
import { formatInstant } from '@/lib/datetime'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Check, RefreshCw, Undo2, X } from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { getToken, subscribeToken } from '@/lib/auth-token'

import { parseId, type GroupInvitation } from '../api/invitationsApi'
import { invitationActionErrorOf, invitationLoadErrorOf } from '../errors'
import {
  acceptCurrent,
  declineCurrent,
  openInvitation,
  reloadInvitation,
  revokeCurrent,
  useInvitation,
  type InvitationActionResult,
} from '../invitationDetailStore'
import { invitationStatusLabel, invitationStatusVariant } from '../labels'

/** Message for a finished action: null = success, or nothing to say (dropped, ignored, busy). */
function actionMessage(result: InvitationActionResult): string | null {
  if (result.status === 'error' || result.status === 'recovered') {
    return invitationActionErrorOf(result.error)
  }
  return null
}

function BackLink() {
  const { t } = useTranslation()
  return (
    <Link
      to="/groups/invitations"
      className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      {t('invitationDetailPage.tatCaLoiMoi')}
    </Link>
  )
}

/**
 * Invitation detail (WP-2a), the target of the four invitation notifications. The recipient sees the minimal view
 * with Accept / Decline; the current LEADER of the group sees the management view with Revoke and a link back to the
 * group (its invitation list). Anyone else, a former LEADER included, gets the standard "unavailable" state.
 */
export function InvitationDetailPage() {
  const token = useSyncExternalStore(subscribeToken, getToken)
  const invitationId = parseId(useParams().invitationId)
  // The inner page is remounted for another account or another invitation, so messages never carry over.
  return (
    <InvitationDetail key={`${token ?? ''}:${invitationId ?? ''}`} invitationId={invitationId} />
  )
}

function Message({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-3xl">
      <BackLink />
      <PageHeader
        className="mt-2"
        eyebrow={t('invitationDetailPage.khongGianCongTac')}
        title={t('invitationDetailPage.loiMoiVaoNhom')}
      />
      <div
        role="alert"
        className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-6"
      >
        <p className="text-sm text-foreground">{text}</p>
        {onRetry ? (
          <Button variant="outline" className="h-11" onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            {t('invitationDetailPage.thuLai')}
          </Button>
        ) : (
          <Button asChild variant="outline" className="h-11">
            <Link to="/groups">{t('invitationDetailPage.veDanhSachNhom')}</Link>
          </Button>
        )}
      </div>
    </section>
  )
}

function InvitationDetail({ invitationId }: { invitationId: number | null }) {
  const { t } = useTranslation()
  const { status, invitation, error, busy } = useInvitation()
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (invitationId === null) return
    return openInvitation(invitationId)
  }, [invitationId])

  if (invitationId === null) return <Message text={t('invitationDetailPage.loiMoiKhongKhaDung')} />
  if (status === 'idle' || (status === 'loading' && !invitation)) {
    return (
      <section aria-labelledby="page-title" aria-busy="true" className="mx-auto w-full max-w-3xl">
        <BackLink />
        <PageHeader
          className="mt-2"
          eyebrow={t('invitationDetailPage.khongGianCongTac')}
          title={t('invitationDetailPage.loiMoiVaoNhom')}
        />
        <p className="mt-6 rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {t('invitationDetailPage.dangTaiLoiMoi')}
        </p>
      </section>
    )
  }
  if (status === 'unavailable') {
    // 403/404: no invitation data stays on screen (unknown id, someone else's, or a former LEADER).
    return <Message text={t('invitationDetailPage.loiMoiKhongKhaDung2')} />
  }
  if (status === 'error' && !invitation) {
    return <Message text={invitationLoadErrorOf(error)} onRetry={reloadInvitation} />
  }
  if (!invitation) return null

  async function run(action: () => Promise<InvitationActionResult>) {
    setNotice(null)
    setNotice(actionMessage(await action()))
  }

  const pending = invitation.status === 'PENDING'
  const isLeaderView = invitation.viewerRole === 'LEADER'
  const accepted = invitation.status === 'ACCEPTED'

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-3xl">
      <BackLink />
      <PageHeader
        className="mt-2"
        eyebrow={t('invitationDetailPage.khongGianCongTac')}
        title={invitation.groupName || t('invitationDetailPage.loiMoiVaoNhom')}
        description={
          isLeaderView
            ? t('invitationDetailPage.loiMoiDoBanQuan')
            : t('invitationDetailPage.banDuocMoiThamGia')
        }
        actions={
          <Badge variant={invitationStatusVariant(invitation.status)}>
            {invitationStatusLabel(invitation.status)}
          </Badge>
        }
      />

      <p role="status" aria-live="polite" className="mt-6 min-h-6 text-sm text-destructive">
        {notice}
      </p>
      {status === 'error' && (
        <p role="alert" className="text-sm text-destructive">
          {invitationLoadErrorOf(error)}{' '}
          <button type="button" className="text-primary underline" onClick={reloadInvitation}>
            {t('invitationDetailPage.thuLai')}
          </button>
        </p>
      )}

      <div className="rounded-2xl border border-border bg-card p-6 shadow-xs">
        <DetailRows invitation={invitation} leaderView={isLeaderView} />

        {pending && !isLeaderView && (
          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              className="h-11 rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet px-6 font-semibold text-white shadow-sm shadow-primary/20 hover:opacity-95"
              disabled={busy}
              onClick={() => void run(acceptCurrent)}
            >
              <Check aria-hidden="true" />
              {busy ? t('invitationDetailPage.dangXuLy') : t('invitationDetailPage.chapNhan')}
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-full"
              disabled={busy}
              onClick={() => void run(declineCurrent)}
            >
              <X aria-hidden="true" />
              {t('invitationDetailPage.tuChoi')}
            </Button>
          </div>
        )}

        {pending && isLeaderView && (
          <div className="mt-6">
            <Button
              variant="outline"
              className="h-11"
              disabled={busy}
              onClick={() => void run(revokeCurrent)}
            >
              <Undo2 aria-hidden="true" />
              {t('invitationDetailPage.thuHoiLoiMoi')}
            </Button>
          </div>
        )}

        {!pending && (
          <p className="mt-6 text-sm text-muted-foreground">
            {t('invitationDetailPage.loiMoiNayDaKet', {
              statusToLowerCase: invitationStatusLabel(invitation.status).toLowerCase(),
            })}
          </p>
        )}

        {isLeaderView && typeof invitation.groupId === 'number' && (
          <div className="mt-6">
            <Button asChild variant="outline" className="h-11">
              <Link to={`/groups/${invitation.groupId}`}>
                {t('invitationDetailPage.veDanhSachLoiMoi')}
              </Link>
            </Button>
          </div>
        )}
        {!isLeaderView && accepted && typeof invitation.groupId === 'number' && (
          <div className="mt-6">
            <Button asChild className="h-11">
              <Link to={`/groups/${invitation.groupId}`}>{t('invitationDetailPage.moNhom')}</Link>
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}

function DetailRows({
  invitation,
  leaderView,
}: {
  invitation: GroupInvitation
  leaderView: boolean
}) {
  const { t } = useTranslation()
  const zone = useAccountZone()
  const rows: Array<[string, string | undefined]> = [
    [t('invitationDetailPage.nhom'), invitation.groupName],
    [t('invitationDetailPage.moTa'), invitation.groupDescription],
    [t('invitationDetailPage.nguoiMoi'), invitation.inviterDisplayName],
    ...(leaderView
      ? ([
          [t('invitationDetailPage.nguoiDuocMoi'), invitation.recipientFullName],
          ['Email', invitation.recipientEmail],
        ] as Array<[string, string | undefined]>)
      : []),
    [t('invitationDetailPage.guiLuc'), formatInstant(invitation.createdAt, zone)],
    [t('invitationDetailPage.phanHoiLuc'), formatInstant(invitation.resolvedAt, zone)],
  ]
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words text-foreground">{value}</dd>
          </div>
        ))}
    </dl>
  )
}
