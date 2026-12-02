package group16.webapp.modules.assignment.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;

/**
 * Body of {@code POST /v1/assignments/{id}/accept} (WP-5, P0-OP-10). {@code taskVersion} is the version of the Task
 * content the assignee viewed (the {@code taskVersion} of the assignment's task or of the Group Task detail). It is
 * required: a missing body or field is 400 {@code INVALID_INPUT}; a version that is no longer current is 409
 * {@code STALE_VERSION} and the assignment stays PENDING, so the assignee can reopen the details.
 */
public record AssignmentAcceptRequest(
        @NotNull @PositiveOrZero
        @Schema(description = "Task version the assignee viewed; 409 STALE_VERSION if it is not current")
        Integer taskVersion
) {
}
