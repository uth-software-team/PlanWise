package group16.webapp.modules.assignment.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;

/**
 * Leader command on a group task that needs a reason and the task version last read ({@code taskVersion}):
 * reopen a COMPLETED task and cancel an eligible task. The reason must contain a non-whitespace character.
 */
public record AssignmentReopenRequest(
        @NotBlank String reason,
        @NotNull @PositiveOrZero Integer version
) {
}
