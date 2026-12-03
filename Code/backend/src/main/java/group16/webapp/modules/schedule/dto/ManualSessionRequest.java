package group16.webapp.modules.schedule.dto;

import jakarta.validation.constraints.NotNull;

import java.time.Instant;

/**
 * Places an existing, eligible task at the exact time the user chose (E1). The task is the caller's personal task or
 * a group task the caller holds an eligible ACCEPTED assignment for. Half-open {@code [startAt, endAt)}; the range
 * must be ordered, start now or later and stay within one local day of the caller's timezone (400 INVALID_TIME_RANGE).
 */
public record ManualSessionRequest(
        @NotNull Long taskId,
        @NotNull Instant startAt,
        @NotNull Instant endAt
) {
}
