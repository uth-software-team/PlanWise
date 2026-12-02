package group16.webapp.modules.assignment.dto;

import java.time.Instant;

/**
 * One recorded transition of an assignment (WP-6a), as the caller may see it.
 *
 * <p>{@code taskTitle} and {@code groupName} are the names when the event was written; both are null (and
 * {@code snapshotAvailable} false) for rows written before they were recorded: they are never guessed from the live
 * task. {@code occurredAt} and the actor stay null for legacy rows whose values the stored data does not prove
 * ({@code source} BACKFILL). {@code actorType} is ASSIGNEE (the assignee acted), LEADER (someone else acted: only a
 * Leader can act on another member's assignment), SYSTEM (recorded without a person) or UNKNOWN (legacy).
 * {@code actorUserId} and {@code assigneeUserId} are filled only for the current Leader's group view; the personal
 * view never exposes another user's id. {@code canOpen} is true while the caller may open the current task (still an
 * ACTIVE member of the group and the task is not deleted).
 */
public record AssignmentHistoryItemResponse(
        Long id,
        Long assignmentId,
        Integer seq,
        String eventType,
        String fromStatus,
        String toStatus,
        String taskStatusBefore,
        String taskStatusAfter,
        Instant occurredAt,
        String source,
        Long taskId,
        Long groupId,
        String taskTitle,
        String groupName,
        boolean snapshotAvailable,
        String actorType,
        Long actorUserId,
        Long assigneeUserId,
        String reasonCode,
        String reasonText,
        Integer budgetMinutes,
        Integer completedMinutes,
        Integer sessionMinutes,
        boolean canOpen
) {
}
