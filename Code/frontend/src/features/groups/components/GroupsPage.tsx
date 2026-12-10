import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Calendar,
  ChevronRight,
  Inbox,
  Lock,
  MailOpen,
  Plus,
  RefreshCw,
  Users,
} from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { getToken, subscribeToken } from '@/lib/auth-token'

import { listGroups, type GroupSummary } from '../api/groupsApi'
import { loadErrorOf } from '../errors'
import { usePendingCounts } from '../pendingCountsStore'
import { roleLabel } from '../labels'
import { CreateGroupDialog } from './CreateGroupDialog'
import { Initials } from './Initials'
import { PendingCountBadge } from './PendingCountBadge'

/** Results are tagged with the token they were loaded for, so another account's list is never shown. */
type ListState =
  | { token: string | null; status: 'loading' }
  | { token: string | null; status: 'error'; message: string }
  | { token: string | null; status: 'ready'; groups: GroupSummary[] }

/** "Nhóm của tôi" (team design 03.09.16): the caller's groups with their role, and "Tạo nhóm". */
export function GroupsPage() {
  const { t } = useTranslation()
  const pending = usePendingCounts()
  const token = useSyncExternalStore(subscribeToken, getToken)
  const [state, setState] = useState<ListState>({ token: null, status: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)
  const [createOpen, setCreateOpen] = useState(false)

  useEffect(() => {
    if (!token) return
    let active = true
    listGroups().then(
      (groups) => {
        if (active && getToken() === token) setState({ token, status: 'ready', groups })
      },
      (error: unknown) => {
        if (active && getToken() === token) {
          setState({ token, status: 'error', message: loadErrorOf(error) })
        }
      },
    )
    return () => {
      active = false
    }
  }, [token, reloadKey])

  // A state for another token (or before the first result) is shown as loading.
  const view: ListState = state.token === token ? state : { token, status: 'loading' }

  function retry() {
    setState({ token, status: 'loading' })
    setReloadKey((key) => key + 1)
  }

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-6xl">
      <PageHeader
        eyebrow={t('groups.eyebrow')}
        title={t('groups.title')}
        description={t('groups.description')}
        actions={
          <>
            <Button asChild variant="outline" className="h-11 rounded-full">
              <Link to="/groups/inbox">
                <Inbox aria-hidden="true" />
                {t('groups.assignedWork')}
                <PendingCountBadge count={pending.assignments} />
              </Link>
            </Button>
            <Button asChild variant="outline" className="h-11 rounded-full">
              <Link to="/groups/invitations">
                <MailOpen aria-hidden="true" />
                {t('groups.invitations')}
                <PendingCountBadge count={pending.invitations} />
              </Link>
            </Button>
            <Button asChild variant="outline" className="h-11 rounded-full">
              <Link to="/groups/events">
                <Calendar aria-hidden="true" />
                {t('groups.sharedEvents')}
              </Link>
            </Button>
            <Button
              variant="brand"
              className="h-11 rounded-full px-5 font-semibold"
              onClick={() => setCreateOpen(true)}
            >
              <Plus aria-hidden="true" />
              {t('groups.createGroup')}
            </Button>
          </>
        }
      />

      <h2 id="groups-heading" className="mt-10 text-xl font-semibold text-foreground">
        {t('groups.joinedHeading')}
        {view.status === 'ready' && (
          <span className="ml-1.5 font-normal text-muted-foreground">({view.groups.length})</span>
        )}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('groups.joinedSub')}</p>

      <div className="mt-6" aria-live="polite" aria-busy={view.status === 'loading'}>
        {view.status === 'loading' && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {Array.from({ length: 2 }).map((_, idx) => (
              <div key={idx} className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
                <div className="flex items-center gap-4">
                  <Skeleton className="size-14 rounded-2xl" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-5 w-40" />
                    <Skeleton className="h-4 w-24" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {view.status === 'error' && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-destructive/40 bg-destructive/5 p-6"
          >
            <p className="text-sm text-destructive">{view.message}</p>
            <Button variant="outline" className="h-11" onClick={retry}>
              <RefreshCw aria-hidden="true" />
              {t('groupsPage.thuLai')}
            </Button>
          </div>
        )}

        {view.status === 'ready' && view.groups.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
            <Users aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-3 font-medium text-foreground">{t('groups.emptyTitle')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('groups.emptyDesc')}</p>
          </div>
        )}

        {view.status === 'ready' && view.groups.length > 0 && (
          <ul aria-labelledby="groups-heading" className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {view.groups.map((group) => (
              <li key={group.id}>
                <Link
                  to={`/groups/${group.id}`}
                  className="group flex h-full flex-col gap-5 rounded-2xl border border-border bg-card p-5 shadow-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-accent/35 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                >
                  {/* Team design 03.09.16: tile, name and role, chevron top-right; "Xem chi tiết" bottom-right. */}
                  <span className="flex items-start gap-4">
                    <Initials name={group.groupName} className="size-14 text-lg" />
                    <span className="min-w-0 flex-1 pt-1">
                      <span className="block truncate text-lg font-semibold text-foreground">
                        {group.groupName}
                      </span>
                      <span className="mt-1 block text-sm text-muted-foreground">
                        {roleLabel(group.myRole)}
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="mt-1 size-5 shrink-0 text-muted-foreground"
                    />
                  </span>
                  <span className="mt-auto inline-flex items-center gap-1 self-end text-sm font-semibold text-primary">
                    {t('common.viewDetails')}
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="mt-8 flex items-center gap-2 rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground">
        <Lock aria-hidden="true" className="size-4 shrink-0" />
        {t('groups.privacyNote')}
      </p>

      <CreateGroupDialog open={createOpen} onOpenChange={setCreateOpen} />
    </section>
  )
}
