package group16.webapp.modules.schedule.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;

import java.time.Instant;

/**
 * Moves or resizes one CONFIRMED session that has not started (E1). {@code version} is the session version last read
 * (409 STALE_VERSION when it is old). Same range rules as {@link ManualSessionRequest}.
 */
public record SessionMoveRequest(
        @NotNull Instant startAt,
        @NotNull Instant endAt,
        @NotNull @PositiveOrZero Integer version
) {
}
