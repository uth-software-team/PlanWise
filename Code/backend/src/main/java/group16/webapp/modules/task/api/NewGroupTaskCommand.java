package group16.webapp.modules.task.api;

import java.time.Instant;
import java.util.List;

/**
 * Data of a new group task created by a leader through the assignment module (AS-01). {@code categoryOtherLabel}
 * (required for OTHER) and {@code referenceLinks} are optional (WP-5).
 */
public record NewGroupTaskCommand(
        String title,
        String description,
        Instant deadline,
        TaskPriority priority,
        TaskCategory category,
        int estimatedDurationMinutes,
        String categoryOtherLabel,
        List<ReferenceLink> referenceLinks
) {
    /** Without a label and links: every existing caller. */
    public NewGroupTaskCommand(String title, String description, Instant deadline, TaskPriority priority,
                               TaskCategory category, int estimatedDurationMinutes) {
        this(title, description, deadline, priority, category, estimatedDurationMinutes, null, List.of());
    }
}
