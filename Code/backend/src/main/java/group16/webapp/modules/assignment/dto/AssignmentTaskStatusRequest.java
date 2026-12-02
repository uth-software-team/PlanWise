package group16.webapp.modules.assignment.dto;

import group16.webapp.modules.task.api.TaskStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;

/**
 * Task status change by the assignee of an ACCEPTED assignment (AS-03, D17). CANCELLED is reserved for the
 * LEADER and is rejected with 400 INVALID_INPUT. {@code version} is the task version last read (taskVersion).
 */
public record AssignmentTaskStatusRequest(
        @NotNull @Schema(allowableValues = {"TODO", "IN_PROGRESS", "COMPLETED"}) TaskStatus status,
        @NotNull @PositiveOrZero Integer version
) {
}
