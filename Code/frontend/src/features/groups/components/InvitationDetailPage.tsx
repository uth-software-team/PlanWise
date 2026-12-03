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

function formatTime(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('vi-VN')
}

/** Message for a finished action: null = success, or nothing to say (dropped, ignored, busy). */
function actionMessage(result: InvitationActionResult): string | null {
  if (result.status === 'error' || result.status === 'recovered') {
    return invitationActionErrorOf(result.error)
  }
  return null
}

function BackLink() {
  return (
    <Link
      to="/groups/invitations"
      className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      Tất cả lời mời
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
  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-3xl">
      <BackLink />
      <PageHeader className="mt-2" eyebrow="Không gian cộng tác" title="Lời mời vào nhóm" />
      <div
        role="alert"
        className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-6"
      >
        <p className="text-sm text-foreground">{text}</p>
        {onRetry ? (
          <Button variant="outline" className="h-11" onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            Thử lại
          </Button>
        ) : (
          <Button asChild variant="outline" className="h-11">
            <Link to="/groups">Về danh sách nhóm</Link>
          </Button>
        )}
      </div>
    </section>
  )
}

function InvitationDetail({ invitationId }: { invitationId: number | null }) {
  const { status, invitation, error, busy } = useInvitation()
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (invitationId === null) return
    return openInvitation(invitationId)
  }, [invitationId])

  if (invitationId === null) return <Message text="Lời mời không khả dụng." />
  if (status === 'idle' || (status === 'loading' && !invitation)) {
    return (
      <section aria-labelledby="page-title" aria-busy="true" className="mx-auto w-full max-w-3xl">
        <BackLink />
        <PageHeader className="mt-2" eyebrow="Không gian cộng tác" title="Lời mời vào nhóm" />
        <p className="mt-6 rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Đang tải lời mời…
        </p>
      </section>
    )
  }
  if (status === 'unavailable') {
    // 403/404: no invitation data stays on screen (unknown id, someone else's, or a former LEADER).
    return <Message text="Lời mời không khả dụng hoặc bạn không có quyền xem lời mời này." />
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
        eyebrow="Không gian cộng tác"
        title={invitation.groupName || 'Lời mời vào nhóm'}
        description={isLeaderView ? 'Lời mời do bạn quản lý.' : 'Bạn được mời tham gia nhóm này.'}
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
            Thử lại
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
              {busy ? 'Đang xử lý…' : 'Chấp nhận'}
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-full"
              disabled={busy}
              onClick={() => void run(declineCurrent)}
            >
              <X aria-hidden="true" />
              Từ chối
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
              Thu hồi lời mời
            </Button>
          </div>
        )}

        {!pending && (
          <p className="mt-6 text-sm text-muted-foreground">
            Lời mời này đã kết thúc ({invitationStatusLabel(invitation.status).toLowerCase()}),
            không thể thao tác thêm.
          </p>
        )}

        {isLeaderView && typeof invitation.groupId === 'number' && (
          <div className="mt-6">
            <Button asChild variant="outline" className="h-11">
              <Link to={`/groups/${invitation.groupId}`}>Về danh sách lời mời của nhóm</Link>
            </Button>
          </div>
        )}
        {!isLeaderView && accepted && typeof invitation.groupId === 'number' && (
          <div className="mt-6">
            <Button asChild className="h-11">
              <Link to={`/groups/${invitation.groupId}`}>Mở nhóm</Link>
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
  const rows: Array<[string, string | undefined]> = [
    ['Nhóm', invitation.groupName],
    ['Mô tả', invitation.groupDescription],
    ['Người mời', invitation.inviterDisplayName],
    ...(leaderView
      ? ([
          ['Người được mời', invitation.recipientFullName],
          ['Email', invitation.recipientEmail],
        ] as Array<[string, string | undefined]>)
      : []),
    ['Gửi lúc', formatTime(invitation.createdAt)],
    ['Phản hồi lúc', formatTime(invitation.resolvedAt)],
  ]
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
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
