package group16.webapp.modules.assignment.entity;

import group16.webapp.common.entity.AuditableEntity;
import group16.webapp.modules.assignment.api.AssignmentStatus;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import org.hibernate.annotations.ColumnDefault;

import java.time.Instant;

/**
 * One assignment of a group task to a member (V8 {@code task_assignments}). Status transitions are done by
 * conditional updates in {@link group16.webapp.modules.assignment.repository.TaskAssignmentRepository}, so this
 * entity only creates new PENDING rows.
 */
@Entity
@Table(name = "task_assignments")
public class TaskAssignment extends AuditableEntity {

    @Column(name = "task_id", nullable = false, updatable = false)
    private Long taskId;

    @Column(name = "assignee_user_id", nullable = false, updatable = false)
    private Long assigneeUserId;

    @Column(name = "assigned_by_user_id", nullable = false, updatable = false)
    private Long assignedByUserId;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private AssignmentStatus status;

    @Column(name = "decline_reason")
    private String declineReason;

    @Column(name = "responded_at")
    private Instant respondedAt;

    @Column(name = "budget_minutes")
    private Integer budgetMinutes;

    @Column(name = "ended_at")
    private Instant endedAt;

    @Column(name = "ended_by_user_id")
    private Long endedByUserId;

    @Column(name = "ended_reason_code", length = 32)
    private String endedReasonCode;

    @Column(name = "ended_reason_text")
    private String endedReasonText;

    @ColumnDefault("0")
    @Column(name = "lifecycle_seq", nullable = false)
    private Integer lifecycleSeq = 0;

    @ColumnDefault("false")
    @Column(name = "legacy_ambiguous", nullable = false)
    private boolean legacyAmbiguous;

    protected TaskAssignment() {}

    /** A new PENDING assignment (no response yet). */
    public TaskAssignment(Long taskId, Long assigneeUserId, Long assignedByUserId) {
        this.taskId = taskId;
        this.assigneeUserId = assigneeUserId;
        this.assignedByUserId = assignedByUserId;
        this.status = AssignmentStatus.PENDING;
    }

    public Long getTaskId() { return taskId; }
    public Long getAssigneeUserId() { return assigneeUserId; }
    public Long getAssignedByUserId() { return assignedByUserId; }
    public AssignmentStatus getStatus() { return status; }
    public String getDeclineReason() { return declineReason; }
    public Instant getRespondedAt() { return respondedAt; }
    public Integer getBudgetMinutes() { return budgetMinutes; }
    public Instant getEndedAt() { return endedAt; }
    public Long getEndedByUserId() { return endedByUserId; }
    public String getEndedReasonCode() { return endedReasonCode; }
    public String getEndedReasonText() { return endedReasonText; }
    public Integer getLifecycleSeq() { return lifecycleSeq; }
    public boolean isLegacyAmbiguous() { return legacyAmbiguous; }

    /** Scheduling budget of this assignment (reassign: the Leader-confirmed remaining minutes); null = estimate. */
    public void setBudgetMinutes(Integer budgetMinutes) { this.budgetMinutes = budgetMinutes; }

    /** Next per-assignment transition number; the caller holds the assignment row lock FOR UPDATE. */
    public int nextLifecycleSeq() {
        this.lifecycleSeq = this.lifecycleSeq + 1;
        return this.lifecycleSeq;
    }

    /** PENDING -> ACCEPTED by the assignee; sets respondedAt. */
    public void accept(Instant now) {
        this.status = AssignmentStatus.ACCEPTED;
        this.respondedAt = now;
    }

    /** PENDING -> DECLINED by the assignee with a reason (BR-05); sets respondedAt. */
    public void decline(String reason, Instant now) {
        this.status = AssignmentStatus.DECLINED;
        this.declineReason = reason;
        this.respondedAt = now;
    }

    /** PENDING/ACCEPTED -> REVOKED with a terminal reason; respondedAt keeps its value (TV1 decision 2026-11-19). */
    public void end(String reasonCode, String reasonText, Long actorUserId, Instant now) {
        this.status = AssignmentStatus.REVOKED;
        this.endedReasonCode = reasonCode;
        this.endedReasonText = reasonText;
        this.endedByUserId = actorUserId;
        this.endedAt = now;
    }
}
