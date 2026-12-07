import { useAccountZone } from '@/features/auth/session'
import { formatInstant } from '@/lib/datetime'
import { useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, MailOpen, RefreshCw } from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { getToken, subscribeToken } from '@/lib/auth-token'

import { invitationLoadErrorOf } from '../errors'
import {
  goToInvitationPage,
  openInvitationInbox,
  reloadInvitationInbox,
  useInvitationInbox,
} from '../invitationInboxStore'
import { invitationStatusLabel, invitationStatusVariant } from '../labels'

/** "Lời mời vào nhóm" (WP-2a): the signed-in user's PENDING invitations. Accept or decline on the detail page. */
export function InvitationsInboxPage() {
  const token = useSyncExternalStore(subscribeToken, getToken)
  // The inner page is remounted for another account, so its messages never carry over.
  return <InvitationsInbox key={token ?? ''} />
}

function InvitationsInbox() {
  const { t } = useTranslation()
  const zone = useAccountZone()
  const { status, items, page, totalPages, error } = useInvitationInbox()

  useEffect(() => openInvitationInbox(), [])

  const loading = status === 'idle' || (status === 'loading' && items.length === 0)

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-4xl">
      <Link
        to="/groups"
        className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t('invitationsInboxPage.tatCaNhom')}
      </Link>
      <PageHeader
        className="mt-2"
        eyebrow={t('groups.eyebrow')}
        title={t('groups.invitationsTitle')}
        description={t('groups.invitationsDesc')}
        actions={
          <Button
            type="button"
            variant="outline"
            className="h-11 rounded-full"
            disabled={loading}
            onClick={reloadInvitationInbox}
          >
            <RefreshCw aria-hidden="true" />
            {t('common.reload')}
          </Button>
        }
      />

      <div className="mt-6" aria-live="polite" aria-busy={loading}>
        {loading && (
          <div className="space-y-3">
            {Array.from({ length: 2 }).map((_, idx) => (
              <div key={idx} className="rounded-2xl border border-border bg-card p-4 shadow-2xs">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="mt-2 h-4 w-36" />
              </div>
            ))}
          </div>
        )}

        {status === 'error' && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive-border bg-destructive-soft p-4 text-destructive-soft-foreground"
          >
            <span>{invitationLoadErrorOf(error)}</span>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              onClick={reloadInvitationInbox}
            >
              {t('invitationsInboxPage.thuLai')}
            </Button>
          </div>
        )}

        {status === 'ready' && items.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
            <MailOpen aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-3 font-medium text-foreground">{t('groups.emptyInvitationsTitle')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('groups.emptyInvitationsDesc')}</p>
          </div>
        )}

        {items.length > 0 && (
          <ul className="space-y-3">
            {items.map((invitation) => (
              <li key={invitation.id}>
                <Link
                  to={`/groups/invitations/${invitation.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-5 shadow-2xs transition-colors duration-150 hover:border-primary/40 hover:bg-accent/35 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-foreground">
                      {invitation.groupName || t('invitationsInboxPage.nhom')}
                    </span>
                    <span className="mt-1 block text-sm text-muted-foreground">
                      {invitation.inviterDisplayName
                        ? t('invitationsInboxPage.invitationinviterdisplaynameDaMoiBan', {
                            invitationInviterDisplayName: invitation.inviterDisplayName,
                          })
                        : t('invitationsInboxPage.banDuocMoiThamGia')}
                      {invitation.createdAt
                        ? ` · ${formatInstant(invitation.createdAt, zone)}`
                        : ''}
                    </span>
                  </span>
                  <Badge variant={invitationStatusVariant(invitation.status)}>
                    {invitationStatusLabel(invitation.status)}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}

        {totalPages > 1 && (
          <nav
            aria-label={t('invitationsInboxPage.phanTrangLoiMoi')}
            className="mt-6 flex items-center justify-between gap-3"
          >
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={page <= 0 || status === 'loading'}
              onClick={() => goToInvitationPage(page - 1)}
            >
              <ChevronLeft aria-hidden="true" />
              {t('invitationsInboxPage.trangTruoc')}
            </Button>
            <span className="text-sm text-muted-foreground">
              {t('common.pageOf', { page: page + 1, total: totalPages })}
            </span>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={page + 1 >= totalPages || status === 'loading'}
              onClick={() => goToInvitationPage(page + 1)}
            >
              {t('common.nextPage')}
              <ChevronRight aria-hidden="true" />
            </Button>
          </nav>
        )}
      </div>
    </section>
  )
}
