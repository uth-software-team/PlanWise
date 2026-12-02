package group16.webapp.modules.task.api;

import java.time.Instant;
import java.util.List;

/**
 * Read-only view of a group task for the group module (WP-2b, WP-5). Carries only the fields a group member may see:
 * no owner or audit data. {@code version} is the task version an editor or an accepting assignee sends back.
 */
public record GroupTaskView(
        Long taskId,
        String title,
        String description,
        Instant deadline,
        TaskPriority priority,
        TaskStatus status,
        Integer estimatedDurationMinutes,
        Integer version,
        TaskCategory category,
        String categoryOtherLabel,
        List<ReferenceLink> referenceLinks
) {
    /** Without version, category and links (list views and older callers). */
    public GroupTaskView(Long taskId, String title, String description, Instant deadline, TaskPriority priority,
                         TaskStatus status, Integer estimatedDurationMinutes) {
        this(taskId, title, description, deadline, priority, status, estimatedDurationMinutes, null, null, null,
                List.of());
    }
}
