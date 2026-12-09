package group16.webapp.modules.group.dto;

import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskProgressView;
import group16.webapp.modules.task.api.TaskStatus;

import java.time.Instant;

/**
 * One row of the read-only group task list (WP-2b). {@code assignee} is null while nobody is assigned. Task hierarchy
 * (PR-T04): {@code parentTaskId} null = root; {@code progress} null = leaf (no live child).
 */
public record GroupTaskResponse(
        Long id,
        String title,
        Instant deadline,
        TaskPriority priority,
        TaskStatus status,
        Integer estimatedDurationMinutes,
        GroupTaskAssigneeResponse assignee,
        Long parentTaskId,
        TaskProgressView progress
) {
}
