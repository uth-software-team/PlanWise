package group16.webapp.modules.task.dto;

import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskLimits;
import group16.webapp.modules.task.api.TaskPriority;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.time.Instant;

/**
 * New personal task (design doc TaskCreateRequest; BR-01, BR-02). The deadline is optional; a missing
 * description is stored as an empty string; new tasks start as TODO. {@code parentTaskId} (optional, PR-T03) creates the
 * task as a subtask of one of the caller's personal tasks; null creates a root task.
 */
public record TaskCreateRequest(
        @NotBlank @Size(max = 255) String title,
        String description,
        Instant deadline,
        @NotNull TaskPriority priority,
        @NotNull TaskCategory category,
        @NotNull @Positive @Max(TaskLimits.ESTIMATED_DURATION_MAX_MINUTES) Integer estimatedDurationMinutes,
        Long parentTaskId
) {

    /** A root task (no parent). */
    public TaskCreateRequest(String title, String description, Instant deadline, TaskPriority priority,
                             TaskCategory category, Integer estimatedDurationMinutes) {
        this(title, description, deadline, priority, category, estimatedDurationMinutes, null);
    }
}
