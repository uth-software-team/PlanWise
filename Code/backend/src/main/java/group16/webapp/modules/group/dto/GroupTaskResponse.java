package group16.webapp.modules.group.dto;

import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;

import java.time.Instant;

/** One row of the read-only group task list (WP-2b). {@code assignee} is null while nobody is assigned. */
public record GroupTaskResponse(
        Long id,
        String title,
        Instant deadline,
        TaskPriority priority,
        TaskStatus status,
        Integer estimatedDurationMinutes,
        GroupTaskAssigneeResponse assignee
) {
}
