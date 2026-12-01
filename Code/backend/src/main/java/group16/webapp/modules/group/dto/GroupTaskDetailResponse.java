package group16.webapp.modules.group.dto;

import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;

import java.time.Instant;

/** Read-only group task detail (WP-2b): the list fields plus the description. */
public record GroupTaskDetailResponse(
        Long id,
        String title,
        String description,
        Instant deadline,
        TaskPriority priority,
        TaskStatus status,
        Integer estimatedDurationMinutes,
        GroupTaskAssigneeResponse assignee
) {
}
