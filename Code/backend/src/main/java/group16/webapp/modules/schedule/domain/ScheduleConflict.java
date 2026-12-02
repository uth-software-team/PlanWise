package group16.webapp.modules.schedule.domain;

import group16.webapp.common.entity.BaseEntity;
import group16.webapp.modules.schedule.api.ConflictCause;
import group16.webapp.modules.schedule.api.ConflictStatus;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;

import java.time.Instant;

/**
 * One occurrence of a real constraint violation of a CONFIRMED session (V19). At most one ACTIVE row per
 * (session, reason); when the violation disappears the row is RESOLVED and a recurrence gets a new row.
 */
@Entity
@Table(name = "schedule_conflicts")
public class ScheduleConflict extends BaseEntity {

    @Column(name = "owner_user_id", nullable = false, updatable = false)
    private Long ownerUserId;

    @Column(name = "session_id", nullable = false, updatable = false)
    private Long sessionId;

    @Column(name = "assignment_id", updatable = false)
    private Long assignmentId;

    @Column(name = "task_id", nullable = false, updatable = false)
    private Long taskId;

    @Column(name = "reason_code", nullable = false, length = 32, updatable = false)
    private String reasonCode;

    @Enumerated(EnumType.STRING)
    @Column(name = "cause", nullable = false, length = 32, updatable = false)
    private ConflictCause cause;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private ConflictStatus status = ConflictStatus.ACTIVE;

    @Column(name = "detected_at", nullable = false, updatable = false)
    private Instant detectedAt;

    @Column(name = "resolved_at")
    private Instant resolvedAt;

    protected ScheduleConflict() {
    }

    public ScheduleConflict(Long ownerUserId, Long sessionId, Long assignmentId, Long taskId, String reasonCode,
                            ConflictCause cause, Instant detectedAt) {
        this.ownerUserId = ownerUserId;
        this.sessionId = sessionId;
        this.assignmentId = assignmentId;
        this.taskId = taskId;
        this.reasonCode = reasonCode;
        this.cause = cause;
        this.detectedAt = detectedAt;
    }

    public void resolve(Instant now) {
        this.status = ConflictStatus.RESOLVED;
        this.resolvedAt = now;
    }

    public Long getOwnerUserId() {
        return ownerUserId;
    }

    public Long getSessionId() {
        return sessionId;
    }

    public Long getAssignmentId() {
        return assignmentId;
    }

    public Long getTaskId() {
        return taskId;
    }

    public String getReasonCode() {
        return reasonCode;
    }

    public ConflictCause getCause() {
        return cause;
    }

    public ConflictStatus getStatus() {
        return status;
    }

    public Instant getDetectedAt() {
        return detectedAt;
    }

    public Instant getResolvedAt() {
        return resolvedAt;
    }
}
