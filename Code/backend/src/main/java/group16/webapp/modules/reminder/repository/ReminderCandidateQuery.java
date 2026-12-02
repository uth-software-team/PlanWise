package group16.webapp.modules.reminder.repository;

import group16.webapp.modules.notification.api.NotificationType;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;

/**
 * Read-only candidate scan of the deadline reminder job. A candidate is an open, undeleted task with a deadline in
 * the phase window whose recipient (the owner of a personal task; the assignee of the task's ACCEPTED, eligible
 * assignment of a group task: same admission rule as {@code AssignmentApi.acceptedTaskIds}) is an active user and
 * has not yet received this exact reminder: the NOT EXISTS matches the recipient and the full event key (type,
 * task or assignment identity, deadline revision). Already-notified candidates therefore never occupy a batch, and
 * a new assignee is never hidden by the previous recipient's notification. Batches are ordered by
 * {@code (deadline, task id)} and continue after the last row of the previous batch, so a candidate that is skipped
 * at the recheck cannot block the later ones. The scan is only a prefilter: every candidate is rechecked under locks.
 */
@Repository
public class ReminderCandidateQuery {

    public enum Phase {
        UPCOMING(NotificationType.DEADLINE_REMINDER, "t.deadline > :lower AND t.deadline <= :upper"),
        OVERDUE(NotificationType.TASK_OVERDUE, "t.deadline >= :lower AND t.deadline < :upper");

        final NotificationType type;
        final String window;

        Phase(NotificationType type, String window) {
            this.type = type;
            this.window = window;
        }
    }

    /** {@code assignmentId} is null for a personal task. */
    public record Candidate(long taskId, Instant deadline, int deadlineRevision, Long groupId,
                            long recipientUserId, Long assignmentId) {
    }

    private final NamedParameterJdbcTemplate jdbc;

    public ReminderCandidateQuery(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * @param lower      window start (UPCOMING: now, exclusive; OVERDUE: the first-enablement cutoff, inclusive)
     * @param upper      window end (UPCOMING: now + 24h, inclusive; OVERDUE: now, exclusive)
     * @param afterDeadline, afterTaskId  position of the last candidate of the previous batch
     */
    public List<Candidate> find(Phase phase, Instant lower, Instant upper, Instant afterDeadline, long afterTaskId,
                                int limit) {
        String sql = """
                SELECT x.task_id, x.deadline, x.deadline_revision, x.group_id, x.recipient_id, x.assignment_id
                FROM (
                    SELECT t.id AS task_id, t.deadline AS deadline, t.deadline_revision AS deadline_revision,
                           t.group_id AS group_id, t.owner_user_id AS recipient_id,
                           CAST(NULL AS BIGINT) AS assignment_id
                    FROM tasks t
                    WHERE t.group_id IS NULL AND t.deleted_at IS NULL AND t.deadline IS NOT NULL
                      AND t.status IN ('TODO', 'IN_PROGRESS') AND %1$s
                    UNION ALL
                    SELECT t.id, t.deadline, t.deadline_revision, t.group_id, a.assignee_user_id, a.id
                    FROM tasks t
                    JOIN task_assignments a ON a.task_id = t.id AND a.status = 'ACCEPTED'
                                           AND a.legacy_ambiguous = FALSE
                    JOIN group_members gm ON gm.group_id = t.group_id AND gm.user_id = a.assignee_user_id
                                         AND gm.status = 'ACTIVE' AND gm.joined_at <= a.created_at
                    WHERE t.group_id IS NOT NULL AND t.deleted_at IS NULL AND t.deadline IS NOT NULL
                      AND t.status IN ('TODO', 'IN_PROGRESS') AND %1$s
                ) x
                JOIN users u ON u.id = x.recipient_id AND u.is_active = TRUE
                WHERE NOT EXISTS (
                        SELECT 1 FROM notifications n
                        WHERE n.user_id = x.recipient_id
                          AND n.event_key = '%2$s:' || CASE WHEN x.assignment_id IS NULL THEN 'TASK'
                                                            ELSE 'TASK_ASSIGNMENT' END
                                            || ':' || CAST(COALESCE(x.assignment_id, x.task_id) AS VARCHAR(20))
                                            || ':r' || CAST(x.deadline_revision AS VARCHAR(11)))
                  AND (x.deadline > :afterDeadline OR (x.deadline = :afterDeadline AND x.task_id > :afterTaskId))
                ORDER BY x.deadline, x.task_id
                LIMIT :limit
                """.formatted(phase.window, phase.type.name());
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("lower", Timestamp.from(lower))
                .addValue("upper", Timestamp.from(upper))
                .addValue("afterDeadline", Timestamp.from(afterDeadline))
                .addValue("afterTaskId", afterTaskId)
                .addValue("limit", limit);
        return jdbc.query(sql, params, (rs, i) -> {
            long assignment = rs.getLong("assignment_id");
            Long assignmentId = rs.wasNull() ? null : assignment;
            long group = rs.getLong("group_id");
            Long groupId = rs.wasNull() ? null : group;
            return new Candidate(rs.getLong("task_id"), rs.getTimestamp("deadline").toInstant(),
                    rs.getInt("deadline_revision"), groupId, rs.getLong("recipient_id"), assignmentId);
        });
    }
}
