import { CheckCircle2, Trash2, AlertTriangle, Clock } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { ConflictErrorDto } from '@/lib/apiClient'
import type { StaleRecovery } from '../api/scheduleApi'
import type { ProposalBatchResponse } from '../types'

interface ProposalReviewBarProps {
  proposal: ProposalBatchResponse
  conflicts: ConflictErrorDto[]
  isBusy: boolean
  /** Set after Confirm was rejected as stale: `loading` and `failed` lock Confirm, `review` asks for a new look. */
  recovery: StaleRecovery | null
  onRetryRecovery: () => void
  onConfirm: () => Promise<void>
  onDiscard: () => Promise<void>
}

export function ProposalReviewBar({
  proposal,
  conflicts,
  isBusy,
  recovery,
  onRetryRecovery,
  onConfirm,
  onDiscard,
}: ProposalReviewBarProps) {
  const confirmLocked = recovery?.phase === 'loading' || recovery?.phase === 'failed'
  return (
    <div className="space-y-3">
      {/* Main action banner */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-warning-border bg-warning-soft p-4 shadow-xs sm:flex-row sm:items-center">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="proposed">Đề xuất #{proposal.proposalId}</Badge>
            <span className="text-xs font-medium text-warning-soft-foreground">
              Phiên bản {proposal.version} · {proposal.sessions.length} phiên được đề xuất
            </span>
          </div>
          <p className="text-sm text-warning-soft-foreground">
            Xem lại các ô kẻ sọc cam trên lịch. Bấm vào phiên đề xuất để điều chỉnh giờ hoặc xoá
            trước khi xác nhận.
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
            onClick={onConfirm}
            disabled={isBusy || confirmLocked || proposal.sessions.length === 0}
            className="bg-success text-success-foreground hover:bg-success/90"
          >
            <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
            {isBusy ? 'Đang xác nhận…' : 'Xác nhận lịch'}
          </Button>
        </div>
      </div>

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
