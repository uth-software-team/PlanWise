package group16.webapp.modules.groupevent.api;

import group16.webapp.modules.availability.api.TimeRange;

import java.time.Instant;
import java.util.List;

/**
 * Public contract of the group event module for the calendar and scheduling modules. A reservation exists exactly
 * when the user's response is ACCEPTED, the event is SCHEDULED and the user is still an ACTIVE member of its group;
 * PENDING, DECLINED, WITHDRAWN and CANCELLED never reserve time. Both lookups are half-open on {@code [start, end)}.
 */
public interface GroupEventApi {

    /** The user's reserved time ranges overlapping {@code [start, end)}: ranges only, never titles. */
    List<TimeRange> reservedIntervals(Long userId, Instant start, Instant end);

    /** The user's own accepted events overlapping {@code [start, end)} for their Calendar. */
    List<ReservedEvent> reservedEvents(Long userId, Instant start, Instant end);

    record ReservedEvent(Long eventId, Long groupId, String title, Instant startAt, Instant endAt) {
    }
}
