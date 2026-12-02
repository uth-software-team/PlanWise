package group16.webapp.modules.schedule.api;

import java.time.Instant;

/**
 * A committed session for other modules (CG-06): half-open {@code [startAt, endAt)}. No task title; callers that
 * need one ask TaskApi, and privacy-sensitive callers (GR-04) use only the time range.
 *
 * <p>{@code startAt}/{@code endAt} are always the planned times (history and the Calendar keep showing them).
 * A session the owner completed early ({@code completedAt} before {@code endAt}) stops occupying time from
 * {@code completedAt}: callers that need the busy time (scheduling, BUSY/FREE, fixed-event warnings) use
 * {@link #busyEnd()} / {@link #occupiesTime()} instead of {@code endAt}.
 */
public record ScheduledSession(
        Long sessionId,
        Long taskId,
        Instant startAt,
        Instant endAt,
        SessionStatus status,
        int version,
        Instant completedAt
) {

    /** End of the time this session still occupies: the planned end, or the completion time if it came earlier. */
    public Instant busyEnd() {
        return status == SessionStatus.COMPLETED && completedAt != null && completedAt.isBefore(endAt)
                ? completedAt
                : endAt;
    }

    /** False for a session completed at or before its planned start: it occupies nothing. */
    public boolean occupiesTime() {
        return busyEnd().isAfter(startAt);
    }
}
