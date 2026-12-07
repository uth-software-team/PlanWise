import i18n from 'i18next'
import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ChevronLeft, Crown, LogOut, Plus, RefreshCw, UserMinus } from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { GroupAssignmentsPanel } from '@/features/assignments/components/GroupAssignmentsPanel'
import { AssignmentHistorySection } from '@/features/assignments/components/AssignmentHistorySection'
import {
  refreshAssignments,
  useGroupAssignments,
} from '@/features/assignments/groupAssignmentsStore'
import { useCurrentUser } from '@/features/auth/session'
import { cn } from '@/lib/utils'

import { isLeaderOf, type GroupMember } from '../api/groupsApi'
import { loadErrorOf, removeMemberErrorOf, transferErrorOf } from '../errors'
import {
  openGroup,
  reloadGroup,
  removeMember,
  transferLeadership,
  useGroupDetail,
  type WriteResult,
} from '../groupDetailStore'
import { GroupAvailabilityPanel } from './GroupAvailabilityPanel'
import { GroupDashboardPanel } from './GroupDashboardPanel'
import { GroupEventsManagePanel } from './GroupEventsManagePanel'
import { GroupInvitationsPanel } from './GroupInvitationsPanel'
import { MyGroupEventsPanel } from './MyGroupEventsPanel'
import { ConfirmDialog } from './ConfirmDialog'
import { GroupInfoCard } from './GroupInfoCard'
import { GroupTasksPanel } from './GroupTasksPanel'
import { reloadGroupTasks } from '../groupTasksStore'
import { LeaveGroupDialog } from './LeaveGroupDialog'
import { MemberList } from './MemberList'

const MEMBERS_HEADING_ID = 'members-heading'

type MemberAction = { kind: 'transfer' | 'remove'; member: GroupMember; name: string }

/** Focus target when the control that opened a dialog is gone (its row, or every LEADER control). */
function membersHeading(): HTMLElement | null {
  return document.getElementById(MEMBERS_HEADING_ID)
}

/** Message for a finished write: null = success, undefined = dropped (another page/account), else the error. */
function messageOf(
  result: WriteResult,
  errorText: (error: unknown) => string,
): string | null | undefined {
  if (result.status === 'ok') return null
  if (result.status === 'error') return errorText(result.error)
  return undefined
}

/** Parses the :groupId route param; anything but a positive integer is "not found" without a request. */
function parseGroupId(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function BackLink() {
  const { t } = useTranslation()
  return (
    <Link
      to="/groups"
      className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
    >
      <ChevronLeft aria-hidden="true" className="size-4" />
      {t('groupDetailPage.tatCaNhom')}
    </Link>
  )
}

/** Group detail (team design 03.09.34, FE-GR-01a): group info, members, and the email invitation panel for the LEADER. */
export function GroupDetailPage() {
  const { t } = useTranslation()
  const groupId = parseGroupId(useParams().groupId)

  useEffect(() => {
    if (groupId === null) return
    return openGroup(groupId)
  }, [groupId])

  if (groupId === null) {
    return <GroupMessage message={t('groupDetailPage.khongTimThayNhom')} />
  }
  return <GroupDetailView />
}

function GroupMessage({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-6xl">
      <BackLink />
      <PageHeader
        className="mt-2"
        eyebrow={t('groupDetailPage.khongGianCongTac')}
        title={t('groupDetailPage.nhom')}
      />
      <div
        role="alert"
        className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-6"
      >
        <p className="text-sm text-foreground">{message}</p>
        {onRetry ? (
          <Button variant="outline" className="h-11" onClick={onRetry}>
            <RefreshCw aria-hidden="true" />
            {t('groupDetailPage.thuLai')}
          </Button>
        ) : (
          <Button asChild variant="outline" className="h-11">
            <Link to="/groups">{t('groupDetailPage.veDanhSachNhom')}</Link>
          </Button>
        )}
      </div>
    </section>
  )
}

function GroupDetailView() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTaskId = parseGroupId(searchParams.get('taskId') ?? undefined)
  const clearRequestedTaskId = useCallback(() => {
    setSearchParams(
      (prev) => {
        if (!prev.has('taskId')) return prev
        const next = new URLSearchParams(prev)
        next.delete('taskId')
        return next
      },
      { replace: true },
    )
  }, [setSearchParams])
  const { detail, pendingWrite } = useGroupDetail()
  const currentUser = useCurrentUser()
  // The last chosen action stays set while the dialog closes, so Radix can return focus before unmount.
  const [action, setAction] = useState<MemberAction | null>(null)
  const [actionOpen, setActionOpen] = useState(false)

  function openAction(next: MemberAction) {
    setAction(next)
    setActionOpen(true)
  }
  const [leaveOpen, setLeaveOpen] = useState(false)
  // "Phân công công việc" sits in the page header (team design 03.09.34); its dialog lives in the panel.
  const [assignOpen, setAssignOpen] = useState(false)
  const assignmentsState = useGroupAssignments()

  if (detail.status === 'idle' || detail.status === 'loading') {
    return (
      <section aria-labelledby="page-title" aria-busy="true" className="mx-auto w-full max-w-6xl">
        <BackLink />
        <PageHeader
          className="mt-2"
          eyebrow={t('groupDetailPage.khongGianCongTac')}
          title={t('groupDetailPage.nhom')}
        />
        <p className="mt-6 rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {t('groupDetailPage.dangTaiThongTinNhom')}
        </p>
      </section>
    )
  }

  if (detail.status === 'error') {
    // 403/404: no group data stays on screen, only the way back (retry would fail the same way).
    const retry = detail.code === 'OTHER' ? reloadGroup : undefined
    return <GroupMessage message={loadErrorOf(detail.error)} onRetry={retry} />
  }

  const { group } = detail
  const members = group.members ?? []
  // Admin controls need the signed-in user, so nothing appears before /users/me is known.
  const myId = currentUser.status === 'ready' ? currentUser.user.id : undefined
  const isLeader = isLeaderOf(group, myId)
  const myRole = members.find((member) => member.userId === myId)?.role
  // The assignments panel (fe-assignments) is LEADER only and needs both ids.
  const assignments =
    isLeader && myId !== undefined && group.id !== undefined
      ? { groupId: group.id, myUserId: myId }
      : null
  // Losing the LEADER role unmounts the panel and its dialog; don't reopen it if the role comes back.
  if (!assignments && assignOpen) setAssignOpen(false)

  function renderLeaderActions(member: GroupMember, name: string) {
    if (!isLeader || member.userId === myId || member.userId === undefined) return null
    return (
      <span className="flex w-full justify-end gap-2 sm:w-auto">
        <Button
          variant="outline"
          className="h-11"
          disabled={pendingWrite}
          aria-label={t('groupDetailPage.chuyenQuyenTruongNhomCho', { name })}
          onClick={() => openAction({ kind: 'transfer', member, name })}
        >
          <Crown aria-hidden="true" />
          {t('groupDetailPage.chuyenQuyen')}
        </Button>
        {/* Icon only, as in the team design; the aria-label names the action and the member. */}
        <Button
          variant="outline"
          size="icon"
          className="size-11 text-destructive hover:text-destructive"
          disabled={pendingWrite}
          aria-label={t('groupDetailPage.xoaNameKhoiNhom', { name })}
          title={t('groupDetailPage.xoaKhoiNhom')}
          onClick={() => openAction({ kind: 'remove', member, name })}
        >
          <UserMinus aria-hidden="true" />
        </Button>
      </span>
    )
  }

  async function confirmAction(current: MemberAction): Promise<string | null | undefined> {
    const userId = current.member.userId as number
    if (current.kind === 'transfer') {
      return messageOf(await transferLeadership(userId), transferErrorOf)
    }
    return messageOf(await removeMember(userId), removeMemberErrorOf)
  }

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-6xl">
      <BackLink />
      <PageHeader
        className="mt-2"
        eyebrow={t('groupDetailPage.khongGianCongTac')}
        title={group.groupName}
        description={i18n.t('groupDetailPage.detailDescription')}
        actions={
          <>
            {myId !== undefined && myRole && (
              <Button
                variant="outline"
                className="h-11 text-destructive hover:text-destructive"
                disabled={pendingWrite}
                onClick={() => setLeaveOpen(true)}
              >
                <LogOut aria-hidden="true" />
                {t('groupDetailPage.roiNhom')}
              </Button>
            )}
            {assignments && (
              <Button
                className="h-11"
                disabled={
                  assignmentsState.pendingWrite || assignmentsState.list.status === 'forbidden'
                }
                onClick={() => setAssignOpen(true)}
              >
                <Plus aria-hidden="true" />
                {t('groupDetailPage.phanCongCongViec')}
              </Button>
            )}
          </>
        }
      />

      <GroupInfoCard group={group} myRole={myRole} />

      {/* WP-6a + WP-6d: Group dashboard for every ACTIVE member. */}
      {group.id !== undefined && (
        <GroupDashboardPanel
          groupId={group.id}
          members={members}
          isLeader={isLeader}
          onTaskUpdated={() => {
            reloadGroupTasks()
            if (isLeader) void refreshAssignments()
          }}
        />
      )}

      {/* Team design 03.09.34: assignments on the left (LEADER only here), members on the right. */}
      <div
        className={cn(
          'mt-6 grid grid-cols-1 items-start gap-6',
          assignments && 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]',
        )}
      >
        {assignments && (
          <GroupAssignmentsPanel
            groupId={assignments.groupId}
            members={members}
            myUserId={assignments.myUserId}
            assignOpen={assignOpen}
            onAssignOpenChange={setAssignOpen}
          />
        )}

        <div className="space-y-6">
          <div className="rounded-xl border border-border bg-card p-6">
            <h2
              id={MEMBERS_HEADING_ID}
              tabIndex={-1}
              className="text-lg font-semibold text-foreground focus-visible:outline-none"
            >
              {t('groupDetailPage.thanhVien')}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t('groupDetailPage.membersNguoiTrongNhom', { members: members.length })}
            </p>
            <div className="mt-4">
              <MemberList
                members={members}
                headingId={MEMBERS_HEADING_ID}
                renderActions={renderLeaderActions}
              />
            </div>
          </div>

          {/* WP-2a: members join by invitation only; the panel is mounted for the LEADER. */}
          {isLeader && group.id !== undefined && <GroupInvitationsPanel groupId={group.id} />}
        </div>
      </div>

      {/* WP-2b / WP-5: group tasks for every ACTIVE member; Leader can edit from the shared detail dialog. */}
      {group.id !== undefined && (
        <GroupTasksPanel
          groupId={group.id}
          isLeader={isLeader}
          initialTaskId={requestedTaskId}
          onClearInitialTaskId={clearRequestedTaskId}
          onTaskUpdated={
            isLeader
              ? () => {
                  void refreshAssignments()
                }
              : undefined
          }
        />
      )}

      {/* Every member sees BUSY/FREE only (backend requireMember; flow 6). */}
      {group.id !== undefined && (
        <GroupAvailabilityPanel
          groupId={group.id}
          members={members}
          myUserId={myId}
          isLeader={isLeader}
        />
      )}

      {/* Every member (including an invited Leader) sees their own event invitations in this group. */}
      {group.id !== undefined && <MyGroupEventsPanel groupId={group.id} />}

      {/* Leader-only shared group events management. */}
      {isLeader && group.id !== undefined && (
        <GroupEventsManagePanel groupId={group.id} members={members} myUserId={myId} />
      )}

      {/* WP-6b: Leader-only assignment history. */}
      {isLeader && group.id !== undefined && (
        <AssignmentHistorySection mode="group" groupId={group.id} members={members} />
      )}

      {action && (
        <ConfirmDialog
          open={actionOpen}
          onOpenChange={setActionOpen}
          title={
            action.kind === 'transfer'
              ? t('groupDetailPage.chuyenQuyenTruongNhom')
              : t('groupDetailPage.xoaThanhVien')
          }
          confirmLabel={
            action.kind === 'transfer'
              ? t('groupDetailPage.chuyenQuyen')
              : t('groupDetailPage.xoaKhoiNhom')
          }
          destructive={action.kind === 'remove'}
          busy={pendingWrite}
          onConfirm={() => confirmAction(action)}
          focusFallback={membersHeading}
        >
          <p className="text-sm text-foreground">
            {action.kind === 'transfer' ? (
              <>
                <strong className="font-semibold">{action.name}</strong>{' '}
                {t('groupDetailPage.seTroThanhTruongNhom')}
              </>
            ) : (
              <>
                <strong className="font-semibold">{action.name}</strong>{' '}
                {t('groupDetailPage.seKhongConXemDuoc')}
              </>
            )}
          </p>
        </ConfirmDialog>
      )}

      {myId !== undefined && (
        <LeaveGroupDialog
          open={leaveOpen}
          onOpenChange={setLeaveOpen}
          group={group}
          myUserId={myId}
          busy={pendingWrite}
        />
      )}
    </section>
  )
}
