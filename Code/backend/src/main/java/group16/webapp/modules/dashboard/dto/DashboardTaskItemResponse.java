package group16.webapp.modules.dashboard.dto;

import group16.webapp.modules.task.api.TaskStatus;

import java.time.Instant;

/**
 * One row of a dashboard metric list. {@code groupId} is null for a personal task; for group work it is the group the
 * caller is an ACTIVE member of, so {@code (taskId, groupId)} opens the existing authorized detail views.
 */
public record DashboardTaskItemResponse(
        Long taskId,
        Long groupId,
        String title,
        TaskStatus status,
        Instant deadline
) {
}
