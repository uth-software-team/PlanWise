import { networkMessage } from '@/i18n/messages'
import i18n from 'i18next'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, Eye, RefreshCw, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { CONTROL_CLASS } from '@/features/ai/fieldStyles'
import { useCurrentUser } from '@/features/auth/session'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { GroupTaskDetailDialog } from '@/features/groups/components/GroupTaskDetailDialog'
import { formatTaskDateTime, resolveTaskTimeZone } from '@/features/tasks/taskTime'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import { openAcceptedDetail, refreshAccepted, useAcceptedTasks } from '../acceptedTasksStore'
import {
  isValidAssignmentId,
  isValidTaskVersion,
  labelOf,
  PRIORITY_LABEL,
  type Assignment,
} from '../api/assignmentsApi'
import { evaluateAssignmentDeepLink, parseAssignmentReferenceParam } from '../inboxDeepLink'
import {
  acceptInboxAssignment,
  closePendingDetail,
  declineInboxAssignment,
  getInboxSnapshot,
  openInbox,
  openPendingDetail,
  refreshInbox,
  reloadPendingDetail,
  usePendingInbox,
  type RespondResult,
} from '../pendingInboxStore'
import { AcceptedTasksSection } from './AcceptedTasksSection'

const HEADING_ID = 'inbox-heading'

function headingElement(): HTMLElement | null {
  return document.getElementById(HEADING_ID)
}

function listErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    return i18n.t('pendingAssignmentsPage.khongTaiDuocDanhSach', { errorStatus: error.status })
  }
  return error === undefined
    ? i18n.t('pendingAssignmentsPage.khongTaiDuocDanhSach2')
    : networkMessage()
}

/** Message for a finished accept/decline: null = success or nothing to say (dropped, ignored). */
function resultMessage(result: RespondResult): string | null {
  switch (result.status) {
    case 'detail-required':
      return i18n.t('pendingAssignmentsPage.vuiLongMoVaXem')
    case 'invalid':
      return i18n.t('pendingAssignmentsPage.thieuPhienBanCongViec')
    case 'recovered':
      if (result.outcome === 'gone') return i18n.t('pendingAssignmentsPage.goneNotice')
      if (result.outcome === 'pending') {
        if (result.staleVersion) {
          return result.detailRefreshed
            ? i18n.t('pendingAssignmentsPage.congViecVuaDuocCap')
            : i18n.t('pendingAssignmentsPage.congViecVuaDuocCap2')
        }
        return i18n.t('pendingAssignmentsPage.chuaGhiNhanDuocPhan')
      }
      return i18n.t('pendingAssignmentsPage.chuaXacNhanDuocTrang')
    case 'error':
      return result.error instanceof ApiError
        ? i18n.t('pendingAssignmentsPage.khongThucHienDuocErrorstatus', {
            errorStatus: result.error.status,
          })
        : networkMessage()
    default:
      return null
  }
}

/** "Việc được giao" (FE-AS-02 + WP-5): the signed-in user's PENDING assignments, detail-gated Accept, and Accepted tasks. */
export function PendingAssignmentsPage() {
  const token = useSyncExternalStore(subscribeToken, getToken)
  // The inner page is remounted for another account, so its dialog, viewed state and messages never carry over.
  return <PendingInbox key={token ?? ''} />
}

function PendingInbox() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedAssignmentId = parseAssignmentReferenceParam(searchParams.get('assignmentId'))
  const { status, items, error, busyIds, lockedIds, detail, viewedTasks } = usePendingInbox()
  const accepted = useAcceptedTasks()
  const currentUser = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    currentUser.status === 'ready' ? currentUser.user.timezone : undefined,
  )
  const [notice, setNotice] = useState<string | null>(null)
  const [detailStaleNotice, setDetailStaleNotice] = useState<string | null>(null)
  const [target, setTarget] = useState<{ id: number; title: string } | null>(null)
  const [reason, setReason] = useState('')
  const [dialogError, setDialogError] = useState<string | null>(null)

  useEffect(() => openInbox(), [])

  useEffect(() => {
    if (requestedAssignmentId === null) return
    const outcome = evaluateAssignmentDeepLink(
      requestedAssignmentId,
      { status, items },
      { status: accepted.status, items: accepted.items },
    )
    if (outcome.action === 'wait') return

    // Retain ?assignmentId= on load errors so Reload can retry; clear it once resolved or confirmed unavailable.
    if (outcome.clearParam) {
      setSearchParams(
        (prev) => {
          if (!prev.has('assignmentId')) return prev
          const next = new URLSearchParams(prev)
          next.delete('assignmentId')
          return next
        },
        { replace: true },
      )
    }

    void Promise.resolve().then(() => setNotice(outcome.notice))
    if (outcome.action === 'open-pending') {
      void openPendingDetail(outcome.assignmentId)
    } else if (outcome.action === 'open-accepted') {
      void openAcceptedDetail(outcome.assignmentId)
    }
  }, [requestedAssignmentId, status, items, accepted.status, accepted.items, setSearchParams])

  // The dialog closes by itself when its item leaves the list (removed, or gone after a reload).
  const dialogOpen = target !== null && items.some((item) => item.id === target.id)
  const targetBusy = target !== null && busyIds.includes(target.id)
  // Locked = the outcome of the last POST is unconfirmed: nothing may be sent until a GET shows the item PENDING.
  const targetLocked = target !== null && lockedIds.includes(target.id)

  const showNotice = setNotice

  /** GET only. A locked item that is gone after the reload gets the "no longer pending" notice. */
  async function reload() {
    const lockedBefore = lockedIds
    void refreshAccepted()
    const result = await refreshInbox()
    if (result !== 'ok') return
    const { items: after } = getInboxSnapshot()
    if (lockedBefore.some((id) => !after.some((item) => item.id === id))) {
      showNotice(i18n.t('pendingAssignmentsPage.goneNotice'))
    }
    setDialogError(null)
  }

  async function openDetail(assignmentId: number) {
    showNotice(null)
    setDetailStaleNotice(null)
    await openPendingDetail(assignmentId)
  }

  async function accept(assignmentId: number) {
    showNotice(null)
    setDetailStaleNotice(null)
    const result = await acceptInboxAssignment(assignmentId)
    if (result.status === 'ok') {
      // The accepted item now belongs to "Đã nhận" below (GET only).
      void refreshAccepted()
      showNotice(t('pendingAssignmentsPage.daNhanViec'))
      headingElement()?.focus()
      return
    }
    if (result.status === 'recovered' && result.staleVersion && result.outcome === 'pending') {
      setDetailStaleNotice(
        result.detailRefreshed ? i18n.t('pendingAssignmentsPage.staleDetailNotice') : null,
      )
    }
    showNotice(resultMessage(result))
  }

  async function submitDecline() {
    if (!target || targetBusy || targetLocked) return
    setDialogError(null)
    const result = await declineInboxAssignment(target.id, reason)
    if (result.status === 'invalid') {
      setDialogError(t('pendingAssignmentsPage.vuiLongNhapLyDo'))
    } else if (result.status === 'ok') {
      showNotice(t('pendingAssignmentsPage.daTuChoiViecDuoc'))
    } else if (result.status === 'recovered' && result.outcome === 'gone') {
      // The item left the list, so the dialog closes by itself; the notice stays on the page.
      showNotice(resultMessage(result))
    } else {
      // 'pending' and 'unknown' keep the dialog open, so the message is shown inside it.
      setDialogError(resultMessage(result))
    }
  }

  const loading = status === 'idle' || (status === 'loading' && items.length === 0)
  const detailAssignmentId = detail.status === 'closed' ? null : detail.assignmentId
  const detailBusy = detailAssignmentId !== null && busyIds.includes(detailAssignmentId)
  const detailLocked = detailAssignmentId !== null && lockedIds.includes(detailAssignmentId)
  const detailViewed =
    detailAssignmentId !== null &&
    detail.status === 'ready' &&
    viewedTasks[detailAssignmentId] !== undefined

  return (
    <section aria-labelledby={HEADING_ID} className="mx-auto w-full max-w-4xl">
      <Link
        to="/groups"
        className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-primary focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t('groups.title')}
      </Link>

      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            id={HEADING_ID}
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight text-foreground focus-visible:outline-none"
          >
            {t('groups.inboxTitle')}
          </h1>
          <p className="mt-2 text-muted-foreground">{t('groups.inboxDesc')}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-11 rounded-full"
          disabled={loading}
          onClick={() => void reload()}
        >
          <RefreshCw aria-hidden="true" />
          {t('common.reload')}
        </Button>
      </div>

      <h2 className="mt-8 text-xl font-semibold text-foreground">{t('groups.pendingHeading')}</h2>

      <p role="status" aria-live="polite" className="mt-3 min-h-5 text-sm text-foreground">
        {notice}
      </p>

      <div className="mt-2" aria-busy={loading}>
        {status === 'error' && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
          >
            <p>{listErrorText(error)}</p>
            <Button type="button" variant="outline" className="h-11" onClick={() => void reload()}>
              <RefreshCw aria-hidden="true" />
              {t('pendingAssignmentsPage.thuLai')}
            </Button>
          </div>
        )}

        {loading && (
          <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
            {t('pendingAssignmentsPage.dangTaiDanhSachViec')}
          </p>
        )}

        {status === 'ready' && items.length === 0 && (
          <p className="rounded-xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
            {t('pendingAssignmentsPage.banChuaCoViecNao')}
          </p>
        )}

        {items.length > 0 && (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {items.map((item: Assignment) => {
              const id = item.id as number
              const busy = busyIds.includes(id)
              const locked = lockedIds.includes(id)
              const title = item.task?.title ?? t('pendingAssignmentsPage.congViecKhongCoTieu')
              const canOpenDetail =
                isValidAssignmentId(item.task?.groupId) && isValidAssignmentId(item.task?.taskId)
              const viewed = viewedTasks[id]
              return (
                <li key={id} className="flex flex-wrap items-start justify-between gap-3 p-5">
                  <div className="min-w-0 flex-1 space-y-1">
                    {canOpenDetail ? (
                      <button
                        type="button"
                        onClick={() => void openDetail(id)}
                        className="min-h-11 max-w-full truncate rounded text-left font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {title}
                      </button>
                    ) : (
                      <p className="font-medium text-foreground">{title}</p>
                    )}
                    <p className="text-sm text-muted-foreground">
                      {t('pendingAssignmentsPage.uuTienTaskpriority', {
                        taskPriority: labelOf(PRIORITY_LABEL, item.task?.priority),
                      })}{' '}
                      {formatTaskDateTime(
                        item.task?.deadline,
                        timeZone,
                        t('pendingAssignmentsPage.khongCoHanChot'),
                      )}
                      {viewed
                        ? t('pendingAssignmentsPage.daXemVViewedtaskversion', {
                            viewedTaskVersion: viewed.taskVersion,
                          })
                        : ''}
                    </p>
                    {!viewed && canOpenDetail && (
                      <p className="text-xs text-muted-foreground">
                        {t('pendingAssignmentsPage.moVaXemChiTiet')}
                      </p>
                    )}
                    {locked && (
                      <p className="text-sm text-foreground">
                        {t('pendingAssignmentsPage.chuaXacNhanDuocTrang2')}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {canOpenDetail && (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11"
                        disabled={busy}
                        aria-label={t('pendingAssignmentsPage.xemChiTietTitle', { title })}
                        onClick={() => void openDetail(id)}
                      >
                        <Eye aria-hidden="true" />
                        {t('pendingAssignmentsPage.xemChiTiet')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={busy || locked}
                      aria-label={t('pendingAssignmentsPage.tuChoiViecTitle', { title })}
                      onClick={() => {
                        showNotice(null)
                        setReason('')
                        setDialogError(null)
                        setTarget({ id, title })
                      }}
                    >
                      <X aria-hidden="true" />
                      {t('pendingAssignmentsPage.tuChoi')}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <AcceptedTasksSection />

      <GroupTaskDetailDialog
        detail={detail}
        timeZone={timeZone}
        canEdit={false}
        focusFallback={headingElement}
        detailNotice={detailStaleNotice}
        onRequestClose={() => {
          setDetailStaleNotice(null)
          closePendingDetail()
        }}
        onReload={() => {
          setDetailStaleNotice(null)
          void reloadPendingDetail()
        }}
        footerActions={(task) => {
          if (detailAssignmentId === null) return null
          const canAcceptDetail =
            detailViewed && !detailBusy && !detailLocked && isValidTaskVersion(task.taskVersion)
          return (
            <>
              <Button
                type="button"
                variant="outline"
                className="h-11"
                disabled={detailBusy || detailLocked}
                onClick={() => {
                  const title = task.title || t('pendingAssignmentsPage.congViecKhongCoTieu')
                  setDetailStaleNotice(null)
                  closePendingDetail()
                  showNotice(null)
                  setReason('')
                  setDialogError(null)
                  setTarget({ id: detailAssignmentId, title })
                }}
              >
                <X aria-hidden="true" />
                {t('pendingAssignmentsPage.tuChoi')}
              </Button>
              <Button
                type="button"
                className="h-11"
                disabled={!canAcceptDetail}
                onClick={() => void accept(detailAssignmentId)}
              >
                <Check aria-hidden="true" />
                {detailBusy
                  ? t('pendingAssignmentsPage.dangXuLy')
                  : t('pendingAssignmentsPage.nhanViec')}
              </Button>
            </>
          )
        }}
      />

      <GroupDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open && !targetBusy) setTarget(null)
        }}
        title={t('pendingAssignmentsPage.tuChoiViecDuocGiao')}
        description={target?.title}
        focusFallback={headingElement}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submitDecline()
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="decline-reason">{t('pendingAssignmentsPage.lyDoTuChoi')}</Label>
            <textarea
              id="decline-reason"
              className={`${CONTROL_CLASS} min-h-24`}
              value={reason}
              disabled={targetBusy}
              aria-invalid={dialogError ? true : undefined}
              aria-describedby={dialogError ? 'decline-reason-error' : undefined}
              onChange={(event) => setReason(event.target.value)}
            />
            {dialogError && (
              <p id="decline-reason-error" role="alert" className="text-sm text-destructive">
                {dialogError}
              </p>
            )}
          </div>
          {targetLocked && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted p-3 text-sm text-foreground"
            >
              <p>
                {t('pendingAssignmentsPage.chuaXacNhanDuocTrang3')}
                {t('pendingAssignmentsPage.kiemTra')}
              </p>
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={() => void reload()}
              >
                <RefreshCw aria-hidden="true" />
                {t('pendingAssignmentsPage.taiLai')}
              </Button>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={targetBusy}
              onClick={() => setTarget(null)}
            >
              {t('pendingAssignmentsPage.huy')}
            </Button>
            <Button type="submit" className="h-11" disabled={targetBusy || targetLocked}>
              {t('pendingAssignmentsPage.tuChoiViec')}
            </Button>
          </div>
        </form>
      </GroupDialog>
    </section>
  )
}
