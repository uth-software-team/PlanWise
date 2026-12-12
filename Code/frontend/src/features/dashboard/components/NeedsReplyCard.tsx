import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ArrowRight, BellRing, Calendar, Inbox, MailOpen } from 'lucide-react'

import { usePendingCounts } from '@/features/groups/pendingCountsStore'

const rowClass =
  'flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/**
 * "Cần bạn phản hồi" on /overview (UI/UX audit Phase 3, 3.2): pending assignments and invitations with links to
 * where they are answered. Hidden while loading, on error and when nothing is pending. Group events have no
 * server-side "my response" filter, so they only get a link.
 */
export function NeedsReplyCard() {
  const { t } = useTranslation()
  const { assignments, invitations } = usePendingCounts()
  const hasAssignments = assignments !== null && assignments > 0
  const hasInvitations = invitations !== null && invitations > 0
  if (!hasAssignments && !hasInvitations) return null

  return (
    <section
      aria-labelledby="needs-reply-heading"
      className="rounded-xl border border-border bg-card p-5"
    >
      <h2
        id="needs-reply-heading"
        className="flex items-center gap-2 text-base font-semibold text-foreground"
      >
        <BellRing aria-hidden="true" className="size-4 text-muted-foreground" />
        {t('pendingCounts.canBanPhanHoi')}
      </h2>
      <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {hasAssignments && (
          <li>
            <Link to="/groups/inbox" className={rowClass}>
              <span className="flex min-w-0 items-center gap-2">
                <Inbox aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                {t('pendingCounts.viecDuocGiao', { count: assignments })}
              </span>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
            </Link>
          </li>
        )}
        {hasInvitations && (
          <li>
            <Link to="/groups/invitations" className={rowClass}>
              <span className="flex min-w-0 items-center gap-2">
                <MailOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                {t('pendingCounts.loiMoi', { count: invitations })}
              </span>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
            </Link>
          </li>
        )}
        <li>
          <Link to="/groups/events" className={rowClass}>
            <span className="flex min-w-0 items-center gap-2">
              <Calendar aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              {t('pendingCounts.suKienNhom')}
            </span>
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
          </Link>
        </li>
      </ul>
    </section>
  )
}
