package group16.webapp.modules.task.api;

import java.time.Instant;
import java.util.List;

/**
 * Data of a new group task created by a leader through the assignment module (AS-01). {@code categoryOtherLabel}
 * (required for OTHER) and {@code referenceLinks} are optional (WP-5). {@code parentTaskId} (optional,
 * PR-T04) creates the task as a subtask of a task of the same group; null creates a root task.
 */
public record NewGroupTaskCommand(
        String title,
        String description,
        Instant deadline,
        TaskPriority priority,
        TaskCategory category,
        int estimatedDurationMinutes,
        String categoryOtherLabel,
        List<ReferenceLink> referenceLinks,
        Long parentTaskId
) {
    /** Without a label and links: every existing caller. */
    public NewGroupTaskCommand(String title, String description, Instant deadline, TaskPriority priority,
                               TaskCategory category, int estimatedDurationMinutes) {
        this(title, description, deadline, priority, category, estimatedDurationMinutes, null, List.of());
    }

    /** A root task (no parent): callers written before PR-T04. */
    public NewGroupTaskCommand(String title, String description, Instant deadline, TaskPriority priority,
                               TaskCategory category, int estimatedDurationMinutes, String categoryOtherLabel,
                               List<ReferenceLink> referenceLinks) {
        this(title, description, deadline, priority, category, estimatedDurationMinutes, categoryOtherLabel,
                referenceLinks, null);
    }
}
