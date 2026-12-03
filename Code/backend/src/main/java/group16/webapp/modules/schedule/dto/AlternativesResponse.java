package group16.webapp.modules.schedule.dto;

import java.time.Instant;
import java.util.List;

/**
 * Valid times for the requested duration, nearest to {@code around} first (ties: earlier start). Every choice is
 * inside availability, free of events and sessions, before the task deadline, in the future and within one local day.
 * {@code noSlotReason} is set only when {@code alternatives} is empty: NO_AVAILABILITY_RULE, DEADLINE_PASSED or
 * NO_FREE_SLOT. The search range is returned so the client can say what was looked at.
 */
public record AlternativesResponse(
        List<Alternative> alternatives,
        Instant searchedFrom,
        Instant searchedUntil,
        String noSlotReason
) {

    /** {@code distanceMinutes} is how far {@code startAt} is from the requested instant (absolute value). */
    public record Alternative(Instant startAt, Instant endAt, long distanceMinutes) {
    }
}
