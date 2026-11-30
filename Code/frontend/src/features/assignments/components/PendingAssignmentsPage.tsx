import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Check, RefreshCw, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { CONTROL_CLASS } from '@/features/ai/fieldStyles'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import { refreshAccepted } from '../acceptedTasksStore'
import { labelOf, PRIORITY_LABEL, type Assignment } from '../api/assignmentsApi'
import {
  acceptInboxAssignment,
  declineInboxAssignment,
  getInboxSnapshot,
  openInbox,
  refreshInbox,
  usePendingInbox,
  type RespondResult,
} from '../pendingInboxStore'
import { AcceptedTasksSection } from './AcceptedTasksSection'

const HEADING_ID = 'inbox-heading'
const GONE_NOTICE = 'Việc này không còn ở trạng thái chờ phản hồi.'
const NETWORK = 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.'

function headingElement(): HTMLElement | null {
  return document.getElementById(HEADING_ID)
}

function listErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    return `Không tải được danh sách việc được giao (${error.status}). Vui lòng thử lại.`
  }
  return error === undefined ? 'Không tải được danh sách việc được giao.' : NETWORK
}

function formatDeadline(iso: string | undefined): string {
  if (!iso) return 'Không có hạn chót'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? 'Không có hạn chót' : date.toLocaleString('vi-VN')
}

/** Message for a finished accept/decline: null = success or nothing to say (dropped, ignored). */
function resultMessage(result: RespondResult): string | null {
  switch (result.status) {
    case 'recovered':
      if (result.outcome === 'gone') return GONE_NOTICE
      if (result.outcome === 'pending') {
        return 'Chưa ghi nhận được phản hồi của bạn; việc này vẫn đang chờ. Bạn có thể thử lại.'
      }
      return 'Chưa xác nhận được trạng thái của việc này. Hãy bấm "Tải lại"; bạn chưa thể thao tác với việc này.'
    case 'error':
      return result.error instanceof ApiError
        ? `Không thực hiện được (${result.error.status}). Vui lòng thử lại.`
        : NETWORK
    default:
      return null
  }
}

/** "Việc được giao" (FE-AS-02): the signed-in user's PENDING assignments, accept or decline. */
export function PendingAssignmentsPage() {
  const token = useSyncExternalStore(subscribeToken, getToken)
  // The inner page is remounted for another account, so its dialog and messages never carry over.
  return <PendingInbox key={token ?? ''} />
}

function PendingInbox() {
  const { status, items, error, busyIds, lockedIds } = usePendingInbox()
  const [notice, setNotice] = useState<string | null>(null)
  const [target, setTarget] = useState<{ id: number; title: string } | null>(null)
  const [reason, setReason] = useState('')
  const [dialogError, setDialogError] = useState<string | null>(null)

  useEffect(() => openInbox(), [])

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
      showNotice(GONE_NOTICE)
    }
    setDialogError(null)
  }

  async function accept(item: Assignment) {
    if (item.id === undefined) return
    showNotice(null)
    const result = await acceptInboxAssignment(item.id)
    if (result.status === 'ok') {
      // The accepted item now belongs to "Đã nhận" below (GET only).
      void refreshAccepted()
      showNotice('Đã nhận việc.')
      headingElement()?.focus()
      return
    }
    showNotice(resultMessage(result))
  }

  async function submitDecline() {
    if (!target || targetBusy || targetLocked) return
    setDialogError(null)
    const result = await declineInboxAssignment(target.id, reason)
    if (result.status === 'invalid') {
      setDialogError('Vui lòng nhập lý do từ chối.')
    } else if (result.status === 'ok') {
      showNotice('Đã từ chối việc được giao.')
    } else if (result.status === 'recovered' && result.outcome === 'gone') {
      // The item left the list, so the dialog closes by itself; the notice stays on the page.
      showNotice(resultMessage(result))
    } else {
      // 'pending' and 'unknown' keep the dialog open, so the message is shown inside it.
      setDialogError(resultMessage(result))
    }
  }

  const loading = status === 'idle' || (status === 'loading' && items.length === 0)

  return (
    <section aria-labelledby={HEADING_ID} className="mx-auto w-full max-w-4xl">
      <Link
        to="/groups"
        className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-primary focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Nhóm của tôi
      </Link>

      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            id={HEADING_ID}
            tabIndex={-1}
            className="text-3xl font-semibold tracking-tight text-foreground focus-visible:outline-none"
          >
            Việc được giao
          </h1>
          <p className="mt-2 text-muted-foreground">
            Việc đang chờ bạn phản hồi và việc bạn đã nhận.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={loading}
          onClick={() => void reload()}
        >
          <RefreshCw aria-hidden="true" />
          Tải lại
        </Button>
      </div>

      <h2 className="mt-8 text-xl font-semibold text-foreground">Chờ phản hồi</h2>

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
              Thử lại
            </Button>
          </div>
        )}

        {loading && (
          <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
            Đang tải danh sách việc được giao…
          </p>
        )}

        {status === 'ready' && items.length === 0 && (
          <p className="rounded-xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
            Bạn chưa có việc nào đang chờ phản hồi.
          </p>
        )}

        {items.length > 0 && (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {items.map((item) => {
              const id = item.id as number
              const busy = busyIds.includes(id)
              const locked = lockedIds.includes(id)
              const title = item.task?.title ?? 'Công việc không có tiêu đề'
              return (
                <li key={id} className="flex flex-wrap items-start justify-between gap-3 p-5">
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium text-foreground">{title}</p>
                    <p className="text-sm text-muted-foreground">
                      Ưu tiên {labelOf(PRIORITY_LABEL, item.task?.priority)} ·{' '}
                      {formatDeadline(item.task?.deadline)}
                    </p>
                    {locked && (
                      <p className="text-sm text-foreground">
                        Chưa xác nhận được trạng thái. Hãy bấm &quot;Tải lại&quot; để kiểm tra.
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      className="h-11"
                      disabled={busy || locked}
                      aria-label={`Nhận việc ${title}`}
                      onClick={() => void accept(item)}
                    >
                      <Check aria-hidden="true" />
                      Nhận việc
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={busy || locked}
                      aria-label={`Từ chối việc ${title}`}
                      onClick={() => {
                        showNotice(null)
                        setReason('')
                        setDialogError(null)
                        setTarget({ id, title })
                      }}
                    >
                      <X aria-hidden="true" />
                      Từ chối
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <AcceptedTasksSection />

      <GroupDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open && !targetBusy) setTarget(null)
        }}
        title="Từ chối việc được giao"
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
            <Label htmlFor="decline-reason">Lý do từ chối</Label>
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
                Chưa xác nhận được trạng thái của việc này, nên chưa thể gửi lại. Hãy tải lại để
                kiểm tra.
              </p>
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={() => void reload()}
              >
                <RefreshCw aria-hidden="true" />
                Tải lại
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
              Huỷ
            </Button>
            <Button type="submit" className="h-11" disabled={targetBusy || targetLocked}>
              Từ chối việc
            </Button>
          </div>
        </form>
      </GroupDialog>
    </section>
  )
}
