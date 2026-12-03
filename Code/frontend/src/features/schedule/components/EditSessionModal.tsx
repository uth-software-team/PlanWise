import { useId, useState, type FormEvent } from 'react'
import { AlertCircle, CalendarClock, Lock, Search, Save, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { ApiError, getAuthToken, type ConflictErrorDto } from '@/lib/apiClient'
import { Button } from '@/components/ui/button'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { toZonedLocalInput } from '@/lib/zoned-time'
import {
  formatRangeInZone,
  resolveFormInput,
  validateManualRange,
  type FormInput,
} from '../calendarTime'
import { formatConflictReason, scheduleApi, type ManualActionResult } from '../api/scheduleApi'
import type {
  AlternativesResponse,
  CommittedSession,
  ManualSessionRequest,
  ProposedSession,
} from '../types'

interface EditSessionModalProps {
  session: ProposedSession | null
  batchVersion: number | null
  /** Reasons of the last rejected edit (409 CONSTRAINT_VIOLATION); only those of this session are listed. */
  conflicts: ConflictErrorDto[]
  isBusy: boolean
  errorMessage: string | null
  /** The account's IANA zone: the form reads and shows times in it, never in the browser zone. */
  timeZone: string
  /** E2: whether this draft session is included in the selective Confirm set. */
  isSelected?: boolean
  onToggleSelected?: (sessionId: number) => void
  /** E2: future CONFIRMED sessions of the same task eligible to be replaced. */
  futureCommittedForTask?: CommittedSession[]
  replacementTargetId?: number | null
  onSetReplacement?: (
    proposedSessionId: number,
    target: { sessionId: number; version: number } | null,
  ) => void
  onManualPlaceInstead?: (request: ManualSessionRequest) => Promise<ManualActionResult>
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
  isSelected = true,
  onToggleSelected,
  futureCommittedForTask = [],
  replacementTargetId = null,
  onSetReplacement,
  onManualPlaceInstead,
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
          isSelected={isSelected}
          onToggleSelected={onToggleSelected}
          futureCommittedForTask={futureCommittedForTask}
          replacementTargetId={replacementTargetId}
          onSetReplacement={onSetReplacement}
          onManualPlaceInstead={onManualPlaceInstead}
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
  isSelected: boolean
  onToggleSelected?: (sessionId: number) => void
  futureCommittedForTask: CommittedSession[]
  replacementTargetId: number | null
  onSetReplacement?: (
    proposedSessionId: number,
    target: { sessionId: number; version: number } | null,
  ) => void
  onManualPlaceInstead?: (request: ManualSessionRequest) => Promise<ManualActionResult>
  onClose: () => void
  onSave: (
    sessionId: number,
    startAtIso: string,
    endAtIso: string,
    batchVersion: number,
  ) => Promise<void>
  onDelete: (sessionId: number, batchVersion: number) => Promise<void>
}

const NO_SLOT_LABELS: Record<string, string> = {
  NO_AVAILABILITY_RULE: 'Chưa có quy tắc thời gian rảnh nào để xếp tự động.',
  DEADLINE_PASSED: 'Hạn chót của công việc đã qua.',
  NO_FREE_SLOT: 'Không còn khung giờ trống hợp lệ trong khoảng tìm kiếm.',
}

function EditSessionBody({
  session,
  batchVersion,
  conflicts,
  isBusy,
  errorMessage,
  timeZone,
  isSelected,
  onToggleSelected,
  futureCommittedForTask,
  replacementTargetId,
  onSetReplacement,
  onManualPlaceInstead,
  onClose,
  onSave,
  onDelete,
}: EditSessionBodyProps) {
  const [startLocal, setStartLocal] = useState(() => toZonedLocalInput(session.startAt, timeZone))
  const [endLocal, setEndLocal] = useState(() => toZonedLocalInput(session.endAt, timeZone))
  const [localError, setLocalError] = useState<string | null>(null)
  const [alternatives, setAlternatives] = useState<AlternativesResponse | null>(null)
  const [altLoading, setAltLoading] = useState(false)
  const [altError, setAltError] = useState<string | null>(null)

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

  async function handleFindAlternatives() {
    if (isBusy || altLoading) return
    setAltError(null)
    const start = resolveFormInput(startLocal, session.startAt, timeZone)
    const end = resolveFormInput(endLocal, session.endAt, timeZone)
    const durationMinutes =
      'iso' in start && 'iso' in end && Date.parse(end.iso) > Date.parse(start.iso)
        ? Math.max(
            1,
            Math.min(1440, Math.round((Date.parse(end.iso) - Date.parse(start.iso)) / 60_000)),
          )
        : Math.max(
            1,
            Math.min(
              1440,
              Math.round((Date.parse(session.endAt) - Date.parse(session.startAt)) / 60_000),
            ),
          )
    const around = 'iso' in start ? start.iso : session.startAt
    const token = getAuthToken()
    setAltLoading(true)
    try {
      const res = await scheduleApi.findAlternatives({
        taskId: session.taskId,
        durationMinutes,
        around,
        searchDays: 7,
        limit: 5,
        excludeSessionId: session.sessionId,
      })
      if (getAuthToken() !== token) return
      setAlternatives(res)
    } catch (err) {
      if (getAuthToken() !== token) return
      setAltError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Không tìm được giờ thay thế.',
      )
    } finally {
      if (getAuthToken() === token) setAltLoading(false)
    }
  }

  async function handleManualPlace() {
    if (isBusy || !onManualPlaceInstead) return
    setLocalError(null)
    const start = resolveFormInput(startLocal, session.startAt, timeZone)
    const end = resolveFormInput(endLocal, session.endAt, timeZone)
    const problem = fieldProblem(start, 'Giờ bắt đầu') ?? fieldProblem(end, 'Giờ kết thúc')
    if (problem || !('iso' in start) || !('iso' in end)) {
      setLocalError(problem ?? 'Giờ nhập không hợp lệ.')
      return
    }
    const check = validateManualRange(start.iso, end.iso, timeZone)
    if (!check.ok) {
      setLocalError(check.message ?? 'Khoảng thời gian thủ công không hợp lệ.')
      return
    }
    const res = await onManualPlaceInstead({
      taskId: session.taskId,
      startAt: start.iso,
      endAt: end.iso,
    })
    if (res.ok) {
      onClose()
    } else {
      setLocalError(res.error)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
        <span className="text-xs font-medium text-muted-foreground">Trạng thái hiện tại</span>
        <div className="flex items-center gap-2">
          {isProposed && onToggleSelected && (
            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-foreground">
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => onToggleSelected(session.sessionId)}
                className="h-4 w-4 rounded border-muted-foreground/70 accent-primary"
              />
              <span>Chọn để xác nhận</span>
            </label>
          )}
          <Badge variant={isProposed ? 'proposed' : 'confirmed'}>
            {isProposed ? 'ĐỀ XUẤT' : `${session.status} (Đã chốt)`}
          </Badge>
        </div>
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

          {/* E2: Find nearby valid slots */}
          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">
                Tìm khung giờ hợp lệ gần nhất
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isBusy || altLoading}
                onClick={() => void handleFindAlternatives()}
              >
                <Search aria-hidden="true" className="h-3.5 w-3.5" />
                {altLoading ? 'Đang tìm…' : 'Tìm giờ khác'}
              </Button>
            </div>
            {altError && <p className="text-xs text-destructive">{altError}</p>}
            {alternatives && (
              <div className="space-y-1.5 text-xs">
                {alternatives.alternatives.length === 0 ? (
                  <p className="text-muted-foreground">
                    {NO_SLOT_LABELS[alternatives.noSlotReason ?? ''] ??
                      alternatives.noSlotReason ??
                      'Không tìm thấy khung giờ phù hợp.'}{' '}
                    (
                    {formatRangeInZone(
                      alternatives.searchedFrom,
                      alternatives.searchedUntil,
                      timeZone,
                    )}
                    )
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {alternatives.alternatives.map((alt) => (
                      <li key={alt.startAt}>
                        <button
                          type="button"
                          onClick={() => {
                            setStartLocal(toZonedLocalInput(alt.startAt, timeZone))
                            setEndLocal(toZonedLocalInput(alt.endAt, timeZone))
                          }}
                          className="flex w-full items-center justify-between rounded-md border border-border bg-background px-2.5 py-1.5 text-left hover:bg-accent"
                        >
                          <span className="font-medium text-foreground">
                            {formatRangeInZone(alt.startAt, alt.endAt, timeZone)}
                          </span>
                          <span className="text-muted-foreground">
                            cách {alt.distanceMinutes} phút · Chọn
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* E2: Replace an existing future confirmed session of the same task */}
          {futureCommittedForTask.length > 0 && onSetReplacement && (
            <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3">
              <label className="block text-xs font-semibold text-foreground">
                Thay thế phiên đã chốt của công việc này (tùy chọn)
              </label>
              <select
                value={replacementTargetId ? String(replacementTargetId) : ''}
                onChange={(e) => {
                  const raw = e.target.value
                  if (!raw) {
                    onSetReplacement(session.sessionId, null)
                    return
                  }
                  const target = futureCommittedForTask.find((c) => c.sessionId === Number(raw))
                  if (target && typeof target.version === 'number') {
                    onSetReplacement(session.sessionId, {
                      sessionId: target.sessionId,
                      version: target.version,
                    })
                  }
                }}
                disabled={isBusy}
                className="flex h-9 w-full rounded-md border border-muted-foreground/70 bg-background px-2.5 text-xs text-foreground"
              >
                <option value="">Không thay thế phiên đã chốt nào</option>
                {futureCommittedForTask.map((c) => (
                  <option key={c.sessionId} value={String(c.sessionId)}>
                    Phiên #{c.sessionId} · {formatRangeInZone(c.startAt, c.endAt, timeZone)} (v
                    {c.version})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={handleDelete}
                disabled={isBusy || batchVersion === null}
                className="focus-visible:ring-ring"
              >
                <Trash2 aria-hidden="true" className="h-4 w-4" />
                Xoá khỏi nháp
              </Button>
              {onManualPlaceInstead && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleManualPlace()}
                  disabled={isBusy}
                >
                  <CalendarClock aria-hidden="true" className="h-4 w-4" />
                  Đặt thủ công
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={isBusy}>
                Đóng
              </Button>
              <Button type="submit" disabled={isBusy || batchVersion === null}>
                <Save aria-hidden="true" className="h-4 w-4" />
                {isBusy ? 'Đang lưu…' : 'Lưu vào nháp'}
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
