package group16.webapp.modules.task.api;

import java.time.Instant;
import java.util.List;

/**
 * Full replacement of a group task's editable content (WP-5). {@code deadline} null clears it;
 * {@code categoryOtherLabel} null is valid only where the legacy OTHER exception allows it; {@code referenceLinks}
 * is the complete ordered set (empty clears it). {@code expectedVersion} is the task version the editor loaded.
 */
public record GroupTaskUpdateCommand(
        Integer expectedVersion,
        String title,
        String description,
        Instant deadline,
        TaskPriority priority,
        TaskCategory category,
        String categoryOtherLabel,
        int estimatedDurationMinutes,
        List<ReferenceLink> referenceLinks
) {
}
