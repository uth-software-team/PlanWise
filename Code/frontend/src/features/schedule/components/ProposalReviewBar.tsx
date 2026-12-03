import { CheckCircle2, Trash2, AlertTriangle, Clock, Eye, ArrowRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { ConflictErrorDto } from '@/lib/apiClient'
import { formatRangeInZone } from '../calendarTime'
import type { StaleRecovery } from '../api/scheduleApi'
import type { ConfirmPreviewResponse, ConfirmReplacement, ProposalBatchResponse } from '../types'

interface ProposalReviewBarProps {
  proposal: ProposalBatchResponse
  timeZone: string
  selectedSessionIds: number[]
  replacements: ConfirmReplacement[]
  confirmPreview: ConfirmPreviewResponse | null
  confirmPreviewLoading: boolean
  confirmPreviewError: string | null
  conflicts: ConflictErrorDto[]
  isBusy: boolean
  /** Set after Confirm was rejected as stale: `loading` and `failed` lock Confirm, `review` asks for a new look. */
  recovery: StaleRecovery | null
  onToggleSession: (sessionId: number) => void
  onRefreshPreview: () => Promise<unknown>
  onRetryRecovery: () => void
  onConfirm: () => Promise<void>
  onDiscard: () => Promise<void>
}

export function ProposalReviewBar({
  proposal,
  timeZone,
  selectedSessionIds,
  replacements,
  confirmPreview,
  confirmPreviewLoading,
  confirmPreviewError,
  conflicts,
  isBusy,
  recovery,
  onToggleSession,
  onRefreshPreview,
  onRetryRecovery,
  onConfirm,
  onDiscard,
}: ProposalReviewBarProps) {
  const confirmLocked = recovery?.phase === 'loading' || recovery?.phase === 'failed'
  const selectedSet = new Set(selectedSessionIds)
  return (
    <div className="space-y-3">
      {/* Main action banner */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-warning-border bg-warning-soft p-4 shadow-xs sm:flex-row sm:items-center">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="proposed">Đề xuất #{proposal.proposalId}</Badge>
            <span className="text-xs font-medium text-warning-soft-foreground">
              Phiên bản {proposal.version} · Đã chọn {selectedSessionIds.length}/
              {proposal.sessions.length} phiên
              {replacements.length > 0 ? ` · Thay thế ${replacements.length} phiên đã chốt` : ''}
            </span>
          </div>
          <p className="text-sm text-warning-soft-foreground">
            Bấm vào từng phiên trên lịch để đổi giờ, tìm khung giờ khác hoặc đặt thủ công. Các phiên
            không được chọn sẽ giữ lại công việc và thời lượng chưa xếp.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onDiscard}
            disabled={isBusy}
            className="border-warning-border bg-card text-warning-soft-foreground hover:bg-warning-border/30"
          >
            <Trash2 aria-hidden="true" className="h-4 w-4" />
            Bỏ đề xuất
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void onRefreshPreview()}
            disabled={isBusy || confirmPreviewLoading || selectedSessionIds.length === 0}
            className="border-warning-border bg-card text-warning-soft-foreground hover:bg-warning-border/30"
          >
            <Eye aria-hidden="true" className="h-4 w-4" />
            {confirmPreviewLoading ? 'Đang xem trước…' : 'Xem trước xác nhận'}
          </Button>
          <Button
            type="button"
            onClick={onConfirm}
            disabled={isBusy || confirmLocked || selectedSessionIds.length === 0}
            className="bg-success text-success-foreground hover:bg-success/90"
          >
            <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
            {isBusy ? 'Đang xác nhận…' : `Xác nhận (${selectedSessionIds.length})`}
          </Button>
        </div>
      </div>

      {/* Selective session checklist */}
      {proposal.sessions.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-foreground">
              Chọn các phiên sẽ chốt ({selectedSessionIds.length}/{proposal.sessions.length})
            </span>
            <span className="text-muted-foreground">
              Bỏ chọn một phiên sẽ không chốt phiên đó và giữ nguyên thời lượng chưa xếp của công
              việc.
            </span>
          </div>
          <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {proposal.sessions.map((s) => {
              const checked = selectedSet.has(s.sessionId)
              const rep = replacements.find((r) => r.proposedSessionId === s.sessionId)
              return (
                <li key={s.sessionId}>
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-xs hover:bg-accent/40">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isBusy}
                      onChange={() => onToggleSession(s.sessionId)}
                      className="mt-0.5 h-4 w-4 rounded border-muted-foreground/70 accent-primary"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-foreground">
                        {s.taskTitle}
                      </span>
                      <span className="block text-muted-foreground">
                        {formatRangeInZone(s.startAt, s.endAt, timeZone)}
                      </span>
                      {rep && (
                        <span className="mt-0.5 block text-[11px] font-medium text-primary">
                          Thay thế phiên #{rep.replacesSessionId}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {confirmPreviewError && (
        <div
          role="alert"
          className="rounded-xl border border-destructive-border bg-destructive-soft p-3 text-xs text-destructive-soft-foreground"
        >
          {confirmPreviewError}
        </div>
      )}

      {/* E2 Confirm Preview panel */}
      {confirmPreview && (
        <div className="space-y-2 rounded-xl border border-border bg-card p-4 text-xs shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-foreground">
              Xem trước xác nhận (v{confirmPreview.version})
            </span>
            <Badge variant={confirmPreview.valid ? 'confirmed' : 'danger'}>
              {confirmPreview.valid ? 'Hợp lệ để xác nhận' : 'Có xung đột ràng buộc'}
            </Badge>
          </div>

          <p className="text-muted-foreground">
            Sẽ chốt <strong>{confirmPreview.selected.length}</strong> phiên.
            {confirmPreview.unselected.length > 0 && (
              <>
                {' '}
                Có <strong>{confirmPreview.unselected.length}</strong> phiên không được chọn sẽ bị
                huỷ khỏi nháp; phần thời lượng chưa xếp của công việc vẫn được giữ lại.
              </>
            )}
          </p>

          {confirmPreview.replacements.length > 0 && (
            <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-2.5">
              <p className="font-semibold text-foreground">Thay thế phiên đã chốt (Cũ → Mới):</p>
              <ul className="space-y-1">
                {confirmPreview.replacements.map((r) => (
                  <li key={r.sessionId} className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">Phiên #{r.sessionId}:</span>
                    <span className="line-through opacity-75">
                      {formatRangeInZone(r.oldStartAt, r.oldEndAt, timeZone)}
                    </span>
                    <ArrowRight aria-hidden="true" className="h-3 w-3 text-primary" />
                    <span className="font-semibold text-foreground">
                      {formatRangeInZone(r.newStartAt, r.newEndAt, timeZone)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {confirmPreview.conflicts.length > 0 && (
            <ul className="space-y-1 text-destructive-soft-foreground">
              {confirmPreview.conflicts.map((c, idx) => (
                <li
                  key={`${c.code}-${c.sessionId ?? idx}`}
                  className="rounded border border-destructive-border bg-destructive-soft px-2.5 py-1"
                >
                  {c.sessionId !== null ? `[Phiên #${c.sessionId}] ` : ''}
                  {c.code}: {c.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {recovery?.phase === 'loading' && (
        <div
          role="status"
          className="rounded-xl border border-warning-border bg-warning-soft p-4 text-sm text-warning-soft-foreground"
        >
          Đề xuất này đã được thay đổi ở nơi khác. Đang tải phiên bản mới nhất… Xác nhận bị tạm khoá
          cho đến khi tải xong.
        </div>
      )}
      {recovery?.phase === 'failed' && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          <span>
            Đề xuất này đã được thay đổi ở nơi khác và không tải được phiên bản mới nhất (
            {recovery.message}). Xác nhận bị tạm khoá.
          </span>
          <Button type="button" variant="outline" size="sm" onClick={onRetryRecovery}>
            Thử tải lại
          </Button>
        </div>
      )}
      {recovery?.phase === 'review' && (
        <div
          role="status"
          className="rounded-xl border border-warning-border bg-warning-soft p-4 text-sm text-warning-soft-foreground"
        >
          Đề xuất này đã được thay đổi ở nơi khác. Phiên bản mới nhất (v{proposal.version}) đang
          hiển thị bên dưới. Hãy xem lại thay đổi rồi bấm{' '}
          <span className="font-semibold">Xác nhận lịch</span> một lần nữa.
        </div>
      )}

      {/* Unscheduled tasks warning (INSUFFICIENT_TIME / DEADLINE_PASSED) */}
      {proposal.unscheduledTasks.length > 0 && (
        <div className="rounded-xl border border-warning-border bg-warning-soft p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-warning-soft-foreground">
            <Clock aria-hidden="true" className="h-4 w-4 text-warning" />
            <span>
              {proposal.unscheduledTasks.length} công việc không thể xếp đủ trong khoảng thời gian
              này
            </span>
          </div>
          <ul className="mt-2 space-y-1.5 text-xs text-warning-soft-foreground">
            {proposal.unscheduledTasks.map((u) => (
              <li
                key={u.taskId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-border/70 bg-card/80 px-3 py-1.5"
              >
                <span className="font-medium">
                  #{u.taskId} — {u.taskTitle}
                </span>
                <span className="text-warning-soft-foreground">
                  {u.reason === 'DEADLINE_PASSED'
                    ? 'Hạn chót đã qua'
                    : `Không đủ thời gian rảnh (còn thiếu ${u.missingMinutes} phút)`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* HC-01..HC-08 Validation Conflicts (409 CONSTRAINT_VIOLATION) */}
      {conflicts.length > 0 && (
        <div className="rounded-xl border border-destructive-border bg-destructive-soft p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-destructive-soft-foreground">
            <AlertTriangle aria-hidden="true" className="h-4 w-4 text-destructive" />
            <span>Không thể xác nhận — phát hiện {conflicts.length} xung đột ràng buộc:</span>
          </div>
          <ul className="mt-2 space-y-1.5 text-xs text-destructive-soft-foreground">
            {conflicts.map((c, idx) => (
              <li
                key={`${c.code}-${c.sessionId ?? idx}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive-border bg-card px-3 py-1.5"
              >
                <span>
                  {c.sessionId !== null && (
                    <strong className="mr-1.5 font-semibold">[Phiên #{c.sessionId}]</strong>
                  )}
                  {c.message}
                </span>
                <Badge variant="danger">{c.code}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
