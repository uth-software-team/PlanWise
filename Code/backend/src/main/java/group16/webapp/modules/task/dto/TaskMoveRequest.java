package group16.webapp.modules.task.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;

/**
 * Move of a personal task (PR-T03): {@code parentTaskId} is the new parent, null makes the task a root (also the
 * repair of a broken parent link). {@code version} is the moved task's version (409 STALE_VERSION).
 *
 * <p>The {@code parentTaskId} key must be present (an explicit {@code null} moves to root): a body without it, e.g.
 * a misspelled key, is 400 INVALID_INPUT and never detaches the task by accident.
 */
public record TaskMoveRequest(
        @JsonProperty(required = true)
        @Schema(description = "New parent; null makes the task a root", nullable = true)
        Long parentTaskId,
        @NotNull Integer version
) {
}
