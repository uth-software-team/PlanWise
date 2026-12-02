package group16.webapp.modules.assignment.dto;

import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;

/**
 * Small task view embedded in an assignment (TV1 decision 2026-11-19). taskStatus is the task's own status,
 * separate from the assignment status. priority/taskStatus are strings until TK-01 publishes the task enums;
 * the allowed values below are the design doc's TaskPriority/TaskStatus and must stay stable. taskVersion is the
 * task's optimistic-lock version, sent back by the assignee to change taskStatus (AS-03) and to accept (WP-5).
 * groupId is the task's actual group (tasks.group_id), so an assignee can open
 * GET /v1/groups/{groupId}/tasks/{taskId} from the inbox, PENDING or ACCEPTED alike; that endpoint still
 * requires an ACTIVE membership, so the id grants nothing by itself.
 */
public record AssignmentTaskSummary(
        Long taskId,
        Long groupId,
        String title,
        Instant deadline,
        @Schema(allowableValues = {"LOW", "MEDIUM", "HIGH", "URGENT"}) String priority,
        @Schema(allowableValues = {"TODO", "IN_PROGRESS", "COMPLETED", "CANCELLED"}) String taskStatus,
        Integer taskVersion
) {
}
