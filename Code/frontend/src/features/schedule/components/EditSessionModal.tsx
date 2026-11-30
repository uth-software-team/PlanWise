import { useState, type FormEvent } from 'react'
import { Lock, Trash2, Save, AlertCircle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { toZonedLocalInput } from '@/lib/zoned-time'
import { formatRangeInZone, resolveFormInput, type FormInput } from '../calendarTime'
import type { ProposedSession } from '../types'

interface EditSessionModalProps {
  session: ProposedSession | null
  batchVersion: number | null
  isBusy: boolean
  errorMessage: string | null
  /** The account's IANA zone: the form reads and shows times in it, never in the browser zone. */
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
  isBusy,
  errorMessage,
  timeZone,
  onClose,
  onSave,
  onDelete,
}: EditSessionModalProps) {
  const [startLocal, setStartLocal] = useState(() =>
    session ? toZonedLocalInput(session.startAt, timeZone) : '',
  )
  const [endLocal, setEndLocal] = useState(() =>
    session ? toZonedLocalInput(session.endAt, timeZone) : '',
  )
  const [localError, setLocalError] = useState<string | null>(null)

  if (!session) return null

  const startInput = resolveFormInput(startLocal, session.startAt, timeZone)
  const endInput = resolveFormInput(endLocal, session.endAt, timeZone)

  const isProposed = session.status === 'PROPOSED'

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    if (!session || batchVersion === null) return
    setLocalError(null)

    // A field that still shows its original value keeps its original instant; a changed one must exist.
    const start = resolveFormInput(startLocal, session.startAt, timeZone)
    const end = resolveFormInput(endLocal, session.endAt, timeZone)
    const problem = fieldProblem(start, 'Start Time') ?? fieldProblem(end, 'End Time')
    if (problem || !('iso' in start) || !('iso' in end)) {
      setLocalError(problem ?? 'Giờ nhập không hợp lệ.')
      return
    }
    if (Date.parse(start.iso) >= Date.parse(end.iso)) {
      setLocalError('End time must be after start time.')
      return
    }

    await onSave(session.sessionId, start.iso, end.iso, batchVersion)
  }

  async function handleDelete() {
    if (!session || batchVersion === null) return
    await onDelete(session.sessionId, batchVersion)
  }

  return (
    <Dialog
      open={Boolean(session)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={session.taskTitle}
      description={`Task #${session.taskId} • Session #${session.sessionId}`}
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-lg bg-muted px-3 py-2">
          <span className="text-xs font-medium text-muted-foreground">Current Status</span>
          <Badge variant={isProposed ? 'proposed' : 'confirmed'}>
            {isProposed ? 'PROPOSED (Suggestion)' : `${session.status} (Protected)`}
          </Badge>
        </div>

        {(localError || errorMessage) && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div>{localError ?? errorMessage}</div>
          </div>
        )}

        {isProposed ? (
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Start Time
                </label>
                <input
                  type="datetime-local"
                  required
                  value={startLocal}
                  onChange={(e) => setStartLocal(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-muted-foreground/70 px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <RepeatedNote input={startInput} />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  End Time
                </label>
                <input
                  type="datetime-local"
                  required
                  value={endLocal}
                  onChange={(e) => setEndLocal(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-muted-foreground/70 px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <RepeatedNote input={endInput} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Múi giờ tài khoản: {timeZone}</p>

            <div className="flex items-center justify-between gap-2 pt-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={handleDelete}
                disabled={isBusy || batchVersion === null}
              >
                <Trash2 className="h-4 w-4" />
                Remove Session
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={onClose} disabled={isBusy}>
                  Close
                </Button>
                <Button type="submit" disabled={isBusy || batchVersion === null}>
                  <Save className="h-4 w-4" />
                  {isBusy ? 'Saving...' : 'Save Changes'}
                </Button>
              </div>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-success-border bg-success-soft p-3 text-sm text-success-soft-foreground">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              <div>
                Confirmed sessions are protected on your calendar (
                {formatRangeInZone(session.startAt, session.endAt, timeZone)}). Generate a new
                proposal if you want to replan remaining tasks.
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  )
}
