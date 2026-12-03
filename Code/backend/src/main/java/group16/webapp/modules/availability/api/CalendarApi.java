package group16.webapp.modules.availability.api;

import java.time.Instant;
import java.util.List;

/** Busy time of one user for other modules (CG-06; GR-04 group availability). Implemented in CAL-01. */
public interface CalendarApi {

    /**
     * Fixed-event occurrences plus CONFIRMED/COMPLETED sessions overlapping {@code [start, end)}, as time ranges
     * only: never ids, titles or notes (privacy, CG-11).
     */
    List<TimeRange> busyIntervals(Long userId, Instant start, Instant end);

    /** Kind of an {@link AgendaItem}. */
    enum AgendaKind {
        FIXED_EVENT,
        GROUP_EVENT,
        SESSION
    }

    /**
     * One item of the user's own confirmed calendar. {@code completed} is true only for a COMPLETED session.
     * Contains the caller's private titles: never send it to another user or to an external service.
     */
    record AgendaItem(AgendaKind kind, String title, Instant startAt, Instant endAt, boolean completed) {
    }

    /**
     * Read-only (AI assistant, phase 1): the caller's own confirmed calendar overlapping the half-open
     * {@code [start, end)}, the same data as GET /v1/calendar: fixed-event occurrences, accepted shared group events
     * and CONFIRMED/COMPLETED sessions (never PROPOSED), sorted by start, end, kind. Empty for an invalid range.
     */
    default List<AgendaItem> agenda(Long userId, Instant start, Instant end) {
        return List.of();
    }
}
