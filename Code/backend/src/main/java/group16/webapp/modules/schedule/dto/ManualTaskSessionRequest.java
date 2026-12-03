package group16.webapp.modules.schedule.dto;

import group16.webapp.modules.task.dto.TaskCreateRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;

import java.time.Instant;

/**
 * Creates a personal task and its first manual session in one transaction (E1): either both exist afterwards or
 * neither does. The task fields follow {@link TaskCreateRequest}; the session range follows
 * {@link ManualSessionRequest}.
 */
public record ManualTaskSessionRequest(
        @NotNull @Valid TaskCreateRequest task,
        @NotNull Instant startAt,
        @NotNull Instant endAt
) {
}
