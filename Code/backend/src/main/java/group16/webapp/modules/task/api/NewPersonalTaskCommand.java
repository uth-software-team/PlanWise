package group16.webapp.modules.task.api;

import java.time.Instant;

/** Data of a new personal task created together with its first manual session (E1). Validated by the caller's DTO. */
public record NewPersonalTaskCommand(
        String title,
        String description,
        Instant deadline,
        TaskPriority priority,
        TaskCategory category,
        int estimatedDurationMinutes
) {
}
