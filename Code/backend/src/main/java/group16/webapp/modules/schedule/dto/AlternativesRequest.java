package group16.webapp.modules.schedule.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

import java.time.Instant;

/**
 * Asks for the nearest valid times for a task (E2). {@code durationMinutes} is the length wanted (1..1440);
 * {@code around} is the instant the choices are measured from (default: now); the search covers {@code searchDays}
 * (default 7, at most 30) before and after it, never the past. {@code excludeSessionId} names a draft or committed
 * session of the caller that is being moved: it does not block its own alternatives. {@code limit} (default 5, at most
 * 10) bounds the answer.
 */
public record AlternativesRequest(
        @NotNull Long taskId,
        @NotNull @Min(1) @Max(1440) Integer durationMinutes,
        Instant around,
        @Min(1) @Max(30) Integer searchDays,
        @Min(1) @Max(10) Integer limit,
        Long excludeSessionId
) {
}
