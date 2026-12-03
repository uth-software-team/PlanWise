package group16.webapp.modules.schedule.domain;

import group16.webapp.common.entity.AuditableEntity;
import group16.webapp.modules.schedule.api.SessionSource;
import group16.webapp.modules.schedule.api.SessionStatus;
import jakarta.persistence.*;

import java.time.Instant;

@Entity
@Table(name = "schedule_sessions")
public class ScheduleSession extends AuditableEntity {

    /** NULL for a MANUAL session (V22): it never belonged to a draft. */
    @Column(name = "proposal_id")
    private Long proposalId;

    @Column(name = "task_id", nullable = false)
    private Long taskId;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(name = "start_at", nullable = false)
    private Instant startAt;

    @Column(name = "end_at", nullable = false)
    private Instant endAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private SessionStatus status = SessionStatus.PROPOSED;

    @Column(name = "version", nullable = false)
    private Integer version = 0;

    /**
     * Exact provenance of a group-task session (V18): the ACCEPTED assignment it was generated for. NULL for personal
     * tasks and for every row created before V18; never inferred from task, user and timestamps. Immutable once set.
     */
    @Column(name = "assignment_id", updatable = false)
    private Long assignmentId;

    @Enumerated(EnumType.STRING)
    @Column(name = "source", nullable = false, length = 8)
    private SessionSource source = SessionSource.ENGINE;

    /** Durable "the user chose this time" (V22): every MANUAL session, and an ENGINE one the user moved or resized. */
    @Column(name = "manual_intent", nullable = false)
    private boolean manualIntent = false;

    @Column(name = "cancel_reason", length = 32)
    private String cancelReason;

    @Column(name = "cancelled_at")
    private Instant cancelledAt;

    @Column(name = "completed_at")
    private Instant completedAt;

    public Long getProposalId() { return proposalId; }
    public void setProposalId(Long proposalId) { this.proposalId = proposalId; }
    public Long getTaskId() { return taskId; }
    public void setTaskId(Long taskId) { this.taskId = taskId; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public Instant getStartAt() { return startAt; }
    public void setStartAt(Instant startAt) { this.startAt = startAt; }
    public Instant getEndAt() { return endAt; }
    public void setEndAt(Instant endAt) { this.endAt = endAt; }
    public SessionStatus getStatus() { return status; }
    public void setStatus(SessionStatus status) { this.status = status; }
    public Integer getVersion() { return version; }
    public void setVersion(Integer version) { this.version = version; }
    public Long getAssignmentId() { return assignmentId; }
    public void setAssignmentId(Long assignmentId) { this.assignmentId = assignmentId; }
    public SessionSource getSource() { return source; }
    public void setSource(SessionSource source) { this.source = source; }
    public boolean isManualIntent() { return manualIntent; }
    public void setManualIntent(boolean manualIntent) { this.manualIntent = manualIntent; }
    public String getCancelReason() { return cancelReason; }
    public Instant getCancelledAt() { return cancelledAt; }
    public Instant getCompletedAt() { return completedAt; }

    /** Cancels the session keeping its original times; {@code reason} is a short code (V18 cancel_reason). */
    public void cancel(String reason, Instant now) {
        this.status = SessionStatus.CANCELLED;
        this.cancelReason = reason;
        this.cancelledAt = now;
    }

    public void complete(Instant now) {
        this.status = SessionStatus.COMPLETED;
        this.completedAt = now;
    }
}
