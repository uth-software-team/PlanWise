package group16.webapp.modules.availability.dto;

import group16.webapp.modules.availability.api.RecurrenceType;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.util.List;

/**
 * The caller's calendar for {@code [start, end)} (design doc CalendarDTO, UC-10): fixed-event occurrences and
 * CONFIRMED/COMPLETED sessions (PROPOSED sessions are shown by the proposal endpoints). Instants are UTC;
 * {@code timezone} is the user's IANA zone for display.
 */
public record CalendarResponse(
        Instant start,
        Instant end,
        String timezone,
        List<CalendarFixedEvent> fixedEvents,
        List<CalendarSession> sessions,
        /** ACTIVE conflicts (WP-5) of the sessions listed above; only the caller's own, never another user's. */
        List<CalendarConflict> conflicts,
        /**
         * The caller's own accepted shared group events (never pending, declined, withdrawn or cancelled ones):
         * eventId, groupId, title and time only. Open GET /v1/group-events/{eventId} for the rest.
         */
        List<CalendarGroupEvent> groupEvents
) {

    /** Without conflicts (callers that do not know the schedule module). */
    public CalendarResponse(Instant start, Instant end, String timezone, List<CalendarFixedEvent> fixedEvents,
                            List<CalendarSession> sessions) {
        this(start, end, timezone, fixedEvents, sessions, List.of(), List.of());
    }

    /** Without shared group events. */
    public CalendarResponse(Instant start, Instant end, String timezone, List<CalendarFixedEvent> fixedEvents,
                            List<CalendarSession> sessions, List<CalendarConflict> conflicts) {
        this(start, end, timezone, fixedEvents, sessions, conflicts, List.of());
    }

    /** One accepted shared group event of the caller. */
    public record CalendarGroupEvent(Long eventId, Long groupId, String title, Instant startAt, Instant endAt) {
    }

    /**
     * An ACTIVE conflict of one listed session. {@code conflictId} is the id of
     * GET /v1/schedules/conflicts/{id}; {@code reasonCode} is a ConflictCode name; {@code cause} is what changed.
     */
    public record CalendarConflict(
            Long conflictId,
            Long sessionId,
            Long taskId,
            String reasonCode,
            String cause,
            Instant detectedAt
    ) {
    }

    /**
     * One occurrence of a personal event. {@code occurrenceKey} (offset date-time of the original start) identifies the
     * occurrence for scoped edit/delete and stays the same when only that occurrence is moved; an occurrence changed
     * on its own carries its own title/location/url.
     */
    public record CalendarFixedEvent(
            Long fixedEventId,
            String title,
            RecurrenceType recurrenceType,
            Instant startAt,
            Instant endAt,
            String occurrenceKey,
            String location,
            String url
    ) {
        /** Without key and metadata (callers that only know the pre-E1 shape). */
        public CalendarFixedEvent(Long fixedEventId, String title, RecurrenceType recurrenceType, Instant startAt,
                                  Instant endAt) {
            this(fixedEventId, title, recurrenceType, startAt, endAt, null, null, null);
        }
    }

    /** One scheduled session. status is a string until the schedule module (SC-01) publishes SessionStatus. */
    public record CalendarSession(
            Long sessionId,
            Long taskId,
            String taskTitle,
            Instant startAt,
            Instant endAt,
            @Schema(allowableValues = {"CONFIRMED", "COMPLETED"}) String status,
            /** Persisted session version: the {@code version} that POST /v1/schedules/sessions/{id}/complete expects. */
            int version
    ) {
    }
}
