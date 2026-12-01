import { useEffect, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, MailOpen, RefreshCw } from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { getToken, subscribeToken } from '@/lib/auth-token'

import { invitationLoadErrorOf } from '../errors'
import {
  goToInvitationPage,
  openInvitationInbox,
  reloadInvitationInbox,
  useInvitationInbox,
} from '../invitationInboxStore'
import { invitationStatusLabel, invitationStatusVariant } from '../labels'

function formatTime(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('vi-VN')
}

/** "Lời mời vào nhóm" (WP-2a): the signed-in user's PENDING invitations. Accept or decline on the detail page. */
export function InvitationsInboxPage() {
  const token = useSyncExternalStore(subscribeToken, getToken)
  // The inner page is remounted for another account, so its messages never carry over.
  return <InvitationsInbox key={token ?? ''} />
}

function InvitationsInbox() {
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
        Tất cả nhóm
      </Link>
      <PageHeader
        className="mt-2"
        eyebrow="Không gian cộng tác"
        title="Lời mời vào nhóm"
        description="Các lời mời tham gia nhóm đang chờ bạn phản hồi."
        actions={
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={loading}
            onClick={reloadInvitationInbox}
          >
            <RefreshCw aria-hidden="true" />
            Tải lại
          </Button>
        }
      />

      <div className="mt-6" aria-live="polite" aria-busy={loading}>
        {loading && (
          <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
            Đang tải lời mời…
          </p>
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
              Thử lại
            </Button>
          </div>
        )}

        {status === 'ready' && items.length === 0 && (
          <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
            <MailOpen aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-3 font-medium text-foreground">Bạn chưa có lời mời nào đang chờ</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Khi trưởng nhóm mời bạn bằng email, lời mời sẽ xuất hiện ở đây.
            </p>
          </div>
        )}

        {items.length > 0 && (
          <ul className="space-y-3">
            {items.map((invitation) => (
              <li key={invitation.id}>
                <Link
                  to={`/groups/invitations/${invitation.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 transition-[border-color,background-color] duration-150 hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-foreground">
                      {invitation.groupName || 'Nhóm'}
                    </span>
                    <span className="mt-1 block text-sm text-muted-foreground">
                      {invitation.inviterDisplayName
                        ? `${invitation.inviterDisplayName} đã mời bạn`
                        : 'Bạn được mời tham gia'}
                      {invitation.createdAt ? ` · ${formatTime(invitation.createdAt)}` : ''}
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
            aria-label="Phân trang lời mời"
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
              Trang trước
            </Button>
            <span className="text-sm text-muted-foreground">
              Trang {page + 1} / {totalPages}
            </span>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={page + 1 >= totalPages || status === 'loading'}
              onClick={() => goToInvitationPage(page + 1)}
            >
              Trang sau
              <ChevronRight aria-hidden="true" />
            </Button>
          </nav>
        )}
      </div>
    </section>
  )
}
