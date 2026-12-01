package group16.webapp.modules.task.api;

import java.time.Instant;

/**
 * Read-only view of a group task for the group module (WP-2b). Carries only the fields a group member may see:
 * no owner, category, version or audit data.
 */
public record GroupTaskView(
        Long taskId,
        String title,
        String description,
        Instant deadline,
        TaskPriority priority,
        TaskStatus status,
        Integer estimatedDurationMinutes
) {
}
