import { useId, useState, type FormEvent } from 'react'
import { Lock, Trash2, Save, AlertCircle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { ConflictErrorDto } from '@/lib/apiClient'
import { Button } from '@/components/ui/button'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { toZonedLocalInput } from '@/lib/zoned-time'
import { formatRangeInZone, resolveFormInput, type FormInput } from '../calendarTime'
import { formatConflictReason } from '../api/scheduleApi'
import type { ProposedSession } from '../types'

interface EditSessionModalProps {
  session: ProposedSession | null
  batchVersion: number | null
  /** Reasons of the last rejected edit (409 CONSTRAINT_VIOLATION); only those of this session are listed. */
  conflicts: ConflictErrorDto[]
  isBusy: boolean
  errorMessage: string | null
  /** The account's IANA zone: the form reads and shows times in it, never in the browser zone. */
  timeZone: string
  focusFallback?: () => HTMLElement | null
  onClose: () => void
  onSave: (
    sessionId: number,
    startAtIso: string,
    endAtIso: string,
    batchVersion: number,
  ) => Promise<void>
  onDelete: (sessionId: number, batchVersion: number) => Promise<void>
}

function fieldProblem(input: FormInput, label: string): string | null {
  if (input.kind === 'missing') {
    return `${label}: giờ này không tồn tại ở múi giờ tài khoản do đổi giờ (DST). Hãy chọn giờ khác.`
  }
  if (input.kind === 'invalid') return `${label}: giờ nhập không hợp lệ.`
  return null
}

function RepeatedNote({ input }: { input: FormInput }) {
  if (input.kind !== 'repeated') return null
  return (
    <p className="mt-1 text-xs text-warning-soft-foreground">
      Giờ này xuất hiện hai lần do đổi giờ; đang dùng lần đầu ({input.offsets[0]}).
    </p>
  )
}

export function EditSessionModal({
  session,
  batchVersion,
  conflicts,
  isBusy,
  errorMessage,
  timeZone,
  focusFallback,
  onClose,
  onSave,
  onDelete,
}: EditSessionModalProps) {
  // Keep GroupDialog mounted across open/close so Radix runs onCloseAutoFocus and uses focusFallback after delete.
  return (
    <GroupDialog
      open={session !== null}
      onOpenChange={(open) => {
        if (!open && !isBusy) onClose()
      }}
      title={session?.taskTitle ?? 'Chi tiết phiên'}
      description={
        session ? `Công việc #${session.taskId} · Phiên #${session.sessionId}` : undefined
      }
      focusFallback={focusFallback}
    >
      {session && (
        <EditSessionBody
          key={`${session.sessionId}:${session.startAt}:${session.endAt}`}
          session={session}
          batchVersion={batchVersion}
          conflicts={conflicts.filter(
            (c) => c.sessionId === null || c.sessionId === session.sessionId,
          )}
          isBusy={isBusy}
          errorMessage={errorMessage}
          timeZone={timeZone}
          onClose={onClose}
          onSave={onSave}
          onDelete={onDelete}
        />
      )}
    </GroupDialog>
  )
}

interface EditSessionBodyProps {
  session: ProposedSession
  batchVersion: number | null
  conflicts: ConflictErrorDto[]
  isBusy: boolean
  errorMessage: string | null
  timeZone: string
  onClose: () => void
  onSave: (
    sessionId: number,
    startAtIso: string,
    endAtIso: string,
    batchVersion: number,
  ) => Promise<void>
  onDelete: (sessionId: number, batchVersion: number) => Promise<void>
}

function EditSessionBody({
  session,
  batchVersion,
  conflicts,
  isBusy,
  errorMessage,
  timeZone,
  onClose,
  onSave,
  onDelete,
}: EditSessionBodyProps) {
  const [startLocal, setStartLocal] = useState(() => toZonedLocalInput(session.startAt, timeZone))
  const [endLocal, setEndLocal] = useState(() => toZonedLocalInput(session.endAt, timeZone))
  const [localError, setLocalError] = useState<string | null>(null)

  const startId = useId()
  const endId = useId()

  const startInput = resolveFormInput(startLocal, session.startAt, timeZone)
  const endInput = resolveFormInput(endLocal, session.endAt, timeZone)

  const isProposed = session.status === 'PROPOSED'

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    if (isBusy || batchVersion === null) return
    setLocalError(null)

    // A field that still shows its original value keeps its original instant; a changed one must exist.
    const start = resolveFormInput(startLocal, session.startAt, timeZone)
    const end = resolveFormInput(endLocal, session.endAt, timeZone)
    const problem = fieldProblem(start, 'Giờ bắt đầu') ?? fieldProblem(end, 'Giờ kết thúc')
    if (problem || !('iso' in start) || !('iso' in end)) {
      setLocalError(problem ?? 'Giờ nhập không hợp lệ.')
      return
    }
    if (Date.parse(start.iso) >= Date.parse(end.iso)) {
      setLocalError('Giờ kết thúc phải sau giờ bắt đầu.')
      return
    }

    await onSave(session.sessionId, start.iso, end.iso, batchVersion)
  }

  async function handleDelete() {
    if (isBusy || batchVersion === null) return
    await onDelete(session.sessionId, batchVersion)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-lg bg-muted px-3 py-2">
        <span className="text-xs font-medium text-muted-foreground">Trạng thái hiện tại</span>
        <Badge variant={isProposed ? 'proposed' : 'confirmed'}>
          {isProposed ? 'ĐỀ XUẤT' : `${session.status} (Đã chốt)`}
        </Badge>
      </div>

      {(localError || errorMessage) && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div className="min-w-0 space-y-1">
            <p>{localError ?? errorMessage}</p>
            {localError === null && conflicts.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-xs">
                {conflicts.map((c, index) => (
                  <li key={`${c.code}:${index}`}>{formatConflictReason(c.code)}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {isProposed ? (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={startId}
                className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                Giờ bắt đầu
              </label>
              <input
                id={startId}
                type="datetime-local"
                required
                value={startLocal}
                onChange={(e) => setStartLocal(e.target.value)}
                className="mt-1.5 w-full min-w-0 rounded-lg border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <RepeatedNote input={startInput} />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={endId}
                className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              >
                Giờ kết thúc
              </label>
              <input
                id={endId}
                type="datetime-local"
                required
                value={endLocal}
                onChange={(e) => setEndLocal(e.target.value)}
                className="mt-1.5 w-full min-w-0 rounded-lg border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <RepeatedNote input={endInput} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Múi giờ tài khoản: {timeZone}</p>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={handleDelete}
              disabled={isBusy || batchVersion === null}
              className="focus-visible:ring-ring"
            >
              <Trash2 aria-hidden="true" className="h-4 w-4" />
              Xoá phiên
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={isBusy}>
                Đóng
              </Button>
              <Button type="submit" disabled={isBusy || batchVersion === null}>
                <Save aria-hidden="true" className="h-4 w-4" />
                {isBusy ? 'Đang lưu…' : 'Lưu thay đổi'}
              </Button>
            </div>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-lg border border-success-border bg-success-soft p-3 text-sm text-success-soft-foreground">
            <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            <div>
              Phiên đã chốt được bảo vệ trên lịch của bạn (
              {formatRangeInZone(session.startAt, session.endAt, timeZone)}). Hãy tạo đề xuất mới
              nếu bạn muốn lên kế hoạch lại cho các công việc còn lại.
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={onClose} disabled={isBusy}>
              Đóng
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
