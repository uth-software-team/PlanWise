package group16.webapp.modules.assignment.entity;

import group16.webapp.common.entity.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;

import java.time.Instant;

/**
 * One transition of one assignment (V18 {@code assignment_history}). Append-only; read by the WP-6a history
 * endpoints and the group dashboard. {@code taskTitle} and {@code groupName} (V20) are the names when the event was
 * written; rows written before V20 keep NULL.
 */
@Entity
@Table(name = "assignment_history")
public class AssignmentHistory extends BaseEntity {

    @Column(name = "assignment_id", nullable = false, updatable = false)
    private Long assignmentId;

    @Column(name = "seq", nullable = false, updatable = false)
    private Integer seq;

    @Column(name = "task_id", nullable = false, updatable = false)
    private Long taskId;

    @Column(name = "group_id", updatable = false)
    private Long groupId;

    @Column(name = "assignee_user_id", nullable = false, updatable = false)
    private Long assigneeUserId;

    @Column(name = "event_type", nullable = false, updatable = false, length = 32)
    private String eventType;

    @Column(name = "from_status", updatable = false, length = 16)
    private String fromStatus;

    @Column(name = "to_status", updatable = false, length = 16)
    private String toStatus;

    @Column(name = "task_status_before", updatable = false, length = 20)
    private String taskStatusBefore;

    @Column(name = "task_status_after", updatable = false, length = 20)
    private String taskStatusAfter;

    @Column(name = "task_version_after", updatable = false)
    private Integer taskVersionAfter;

    @Column(name = "actor_user_id", updatable = false)
    private Long actorUserId;

    @Column(name = "reason_code", updatable = false, length = 32)
    private String reasonCode;

    @Column(name = "reason_text", updatable = false)
    private String reasonText;

    @Column(name = "occurred_at", updatable = false)
    private Instant occurredAt;

    @Column(name = "budget_minutes", updatable = false)
    private Integer budgetMinutes;

    @Column(name = "completed_minutes", updatable = false)
    private Integer completedMinutes;

    @Column(name = "session_id", updatable = false)
    private Long sessionId;

    @Column(name = "session_minutes", updatable = false)
    private Integer sessionMinutes;

    @Column(name = "sessions_cancelled", updatable = false)
    private Integer sessionsCancelled;

    @Column(name = "legacy_sessions_cancelled", updatable = false)
    private Integer legacySessionsCancelled;

    @Column(name = "legacy_sessions_skipped", updatable = false)
    private Integer legacySessionsSkipped;

    @Column(name = "source", nullable = false, updatable = false, length = 8)
    private String source = "LIVE";

    /** Names when the event was written (V20); NULL for rows written before V20. */
    @Column(name = "task_title", updatable = false, length = 255)
    private String taskTitle;

    @Column(name = "group_name", updatable = false, length = 100)
    private String groupName;

    protected AssignmentHistory() {}

    public AssignmentHistory(Long assignmentId, int seq, Long taskId, Long groupId, Long assigneeUserId,
                             String eventType, Instant occurredAt) {
        this.assignmentId = assignmentId;
        this.seq = seq;
        this.taskId = taskId;
        this.groupId = groupId;
        this.assigneeUserId = assigneeUserId;
        this.eventType = eventType;
        this.occurredAt = occurredAt;
    }

    public AssignmentHistory status(String from, String to) {
        this.fromStatus = from;
        this.toStatus = to;
        return this;
    }

    public AssignmentHistory task(String before, String after, Integer versionAfter) {
        this.taskStatusBefore = before;
        this.taskStatusAfter = after;
        this.taskVersionAfter = versionAfter;
        return this;
    }

    public AssignmentHistory actor(Long actorUserId) {
        this.actorUserId = actorUserId;
        return this;
    }

    public AssignmentHistory reason(String code, String text) {
        this.reasonCode = code;
        this.reasonText = text;
        return this;
    }

    public AssignmentHistory minutes(Integer budget, Integer completed) {
        this.budgetMinutes = budget;
        this.completedMinutes = completed;
        return this;
    }

    public AssignmentHistory session(Long sessionId, Integer sessionMinutes) {
        this.sessionId = sessionId;
        this.sessionMinutes = sessionMinutes;
        return this;
    }

    public AssignmentHistory invalidation(int cancelled, int legacyCancelled, int legacySkipped) {
        this.sessionsCancelled = cancelled;
        this.legacySessionsCancelled = legacyCancelled;
        this.legacySessionsSkipped = legacySkipped;
        return this;
    }

    public Long getAssignmentId() { return assignmentId; }
    public Integer getSeq() { return seq; }
    public Long getTaskId() { return taskId; }
    public Long getGroupId() { return groupId; }
    public Long getAssigneeUserId() { return assigneeUserId; }
    public String getEventType() { return eventType; }
    public String getFromStatus() { return fromStatus; }
    public String getToStatus() { return toStatus; }
    public String getTaskStatusBefore() { return taskStatusBefore; }
    public String getTaskStatusAfter() { return taskStatusAfter; }
    public Integer getTaskVersionAfter() { return taskVersionAfter; }
    public Long getActorUserId() { return actorUserId; }
    public String getReasonCode() { return reasonCode; }
    public String getReasonText() { return reasonText; }
    public Instant getOccurredAt() { return occurredAt; }
    public Integer getBudgetMinutes() { return budgetMinutes; }
    public Integer getCompletedMinutes() { return completedMinutes; }
    public Long getSessionId() { return sessionId; }
    public Integer getSessionMinutes() { return sessionMinutes; }
    public Integer getSessionsCancelled() { return sessionsCancelled; }
    public Integer getLegacySessionsCancelled() { return legacySessionsCancelled; }
    public Integer getLegacySessionsSkipped() { return legacySessionsSkipped; }
    public String getSource() { return source; }
    public String getTaskTitle() { return taskTitle; }
    public String getGroupName() { return groupName; }

    public AssignmentHistory snapshot(String taskTitle, String groupName) {
        this.taskTitle = taskTitle;
        this.groupName = groupName;
        return this;
    }
}
