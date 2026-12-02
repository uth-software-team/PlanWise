package group16.webapp.modules.assignment.dto;

import jakarta.validation.constraints.NotBlank;

/** Revoke an assignment: the reason must contain at least one non-whitespace character (breaking change, WP-4). */
public record AssignmentReasonRequest(
        @NotBlank String reason
) {
}
