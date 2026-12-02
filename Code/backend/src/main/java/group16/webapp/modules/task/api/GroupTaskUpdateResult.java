package group16.webapp.modules.task.api;

import java.time.Instant;
import java.util.List;

/**
 * Outcome of {@link TaskApi#updateGroupTask}. {@code changedFields} is empty for a no-op (nothing was written and the
 * version is unchanged). The previous deadline and estimate let the caller decide whether scheduling is affected.
 */
public record GroupTaskUpdateResult(
        TaskSummary task,
        List<String> changedFields,
        Instant previousDeadline,
        int previousEstimatedDurationMinutes
) {
    public boolean changed() {
        return !changedFields.isEmpty();
    }

    /** True when the deadline or the estimate changed: the only edits that can change a session's validity. */
    public boolean schedulingInputsChanged() {
        return changedFields.contains("deadline") || changedFields.contains("estimatedDurationMinutes");
    }
}
