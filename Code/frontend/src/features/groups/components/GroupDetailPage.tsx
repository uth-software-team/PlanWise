import i18n from 'i18next'
import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ChevronLeft, Crown, LogOut, Plus, RefreshCw, UserMinus } from 'lucide-react'

import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { GroupAssignmentsPanel } from '@/features/assignments/components/GroupAssignmentsPanel'
import { AssignmentHistorySection } from '@/features/assignments/components/AssignmentHistorySection'
import {
  refreshAssignments,
  useGroupAssignments,
} from '@/features/assignments/groupAssignmentsStore'
import { useCurrentUser } from '@/features/auth/session'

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
import { parseSection, withSection, type Section } from '../groupSections'
import { LeaveGroupDialog } from './LeaveGroupDialog'
import { MemberList } from './MemberList'

const MEMBERS_HEADING_ID = 'members-heading'

/** Panels inside a tab keep their own `mt-6`; the tab spaces them with a gap instead. */
const TAB_CONTENT_CLASS = 'flex flex-col gap-6 *:mt-0 data-[state=inactive]:hidden'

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
  // A task link (?taskId=, e.g. from a notification) always shows the tasks section.
  const section: Section =
    requestedTaskId !== null ? 'tasks' : parseSection(searchParams.get('section'))
  const showSection = useCallback(
    (next: Section) => {
      setSearchParams((prev) => withSection(prev, next), { replace: true })
    },
    [setSearchParams],
  )
  const clearRequestedTaskId = useCallback(() => {
    setSearchParams(
      (prev) => {
        if (!prev.has('taskId')) return prev
        // Stay on the tasks section once the task link is consumed.
        const next = withSection(prev, 'tasks')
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
                onClick={() => {
                  showSection('tasks')
                  setAssignOpen(true)
                }}
              >
                <Plus aria-hidden="true" />
                {t('groupDetailPage.phanCongCongViec')}
              </Button>
            )}
          </>
        }
      />

      <GroupInfoCard group={group} myRole={myRole} />

      {/*
        UI/UX audit Phase 3 (3.3): one tab per area. Every panel stays mounted (forceMount, inactive = hidden), so
        stores, open dialogs and in-flight requests behave as when the panels were stacked.
      */}
      {group.id !== undefined && (
        <Tabs
          value={section}
          onValueChange={(value) => showSection(parseSection(value))}
          className="mt-6"
        >
          <TabsList
            aria-label={t('groupDetailPage.cacMucCuaNhom')}
            className="-mx-1 flex-nowrap overflow-x-auto px-1 pb-1 *:shrink-0 *:whitespace-nowrap"
          >
            <TabsTrigger value="overview">{t('groupDetailPage.tabTongQuan')}</TabsTrigger>
            <TabsTrigger value="tasks">{t('groupDetailPage.tabCongViec')}</TabsTrigger>
            <TabsTrigger value="members">{t('groupDetailPage.tabThanhVien')}</TabsTrigger>
            <TabsTrigger value="availability">{t('groupDetailPage.tabLichRanh')}</TabsTrigger>
            <TabsTrigger value="events">{t('groupDetailPage.tabSuKien')}</TabsTrigger>
          </TabsList>

          {/* WP-6a + WP-6d: Group dashboard for every ACTIVE member. */}
          <TabsContent value="overview" forceMount className={TAB_CONTENT_CLASS}>
            <GroupDashboardPanel
              groupId={group.id}
              members={members}
              isLeader={isLeader}
              onTaskUpdated={() => {
                reloadGroupTasks()
                if (isLeader) void refreshAssignments()
              }}
            />
          </TabsContent>

          <TabsContent value="tasks" forceMount className={TAB_CONTENT_CLASS}>
            {/* WP-2b / WP-5: group tasks for every ACTIVE member; Leader can edit from the shared detail dialog. */}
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
            {/* fe-assignments: LEADER only; "Phân công công việc" in the header opens its dialog. */}
            {assignments && (
              <GroupAssignmentsPanel
                groupId={assignments.groupId}
                members={members}
                myUserId={assignments.myUserId}
                assignOpen={assignOpen}
                onAssignOpenChange={setAssignOpen}
              />
            )}
            {/* WP-6b: Leader-only assignment history. */}
            {isLeader && (
              <AssignmentHistorySection mode="group" groupId={group.id} members={members} />
            )}
          </TabsContent>

          <TabsContent value="members" forceMount className={TAB_CONTENT_CLASS}>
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
            {isLeader && <GroupInvitationsPanel groupId={group.id} />}
          </TabsContent>

          {/* Every member sees BUSY/FREE only (backend requireMember; flow 6). */}
          <TabsContent value="availability" forceMount className={TAB_CONTENT_CLASS}>
            <GroupAvailabilityPanel
              groupId={group.id}
              members={members}
              myUserId={myId}
              isLeader={isLeader}
            />
          </TabsContent>

          <TabsContent value="events" forceMount className={TAB_CONTENT_CLASS}>
            {/* Every member (including an invited Leader) sees their own event invitations in this group. */}
            <MyGroupEventsPanel groupId={group.id} />
            {/* Leader-only shared group events management. */}
            {isLeader && (
              <GroupEventsManagePanel groupId={group.id} members={members} myUserId={myId} />
            )}
          </TabsContent>
        </Tabs>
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
