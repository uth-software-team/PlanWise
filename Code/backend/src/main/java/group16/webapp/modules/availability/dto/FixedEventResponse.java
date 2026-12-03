package group16.webapp.modules.availability.dto;

import group16.webapp.modules.availability.api.RecurrenceType;
import io.swagger.v3.oas.annotations.media.ArraySchema;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

/**
 * Personal event as returned by the API. {@code warnings} may contain SESSION_AFFECTED (a create/update overlaps
 * CONFIRMED/COMPLETED sessions, HC-09) and EVENT_OVERLAP (it overlaps another personal event or an accepted group
 * event); both are warnings, never errors, and {@code overlapCheck} says which range was checked.
 * {@code droppedExceptions} counts single-occurrence changes that no longer match the edited series (also reported
 * beforehand by the preview). {@code pastSeriesId} is the event that kept the occurrences before an edit or delete
 * of "this and following" / "all" (they are never changed).
 */
public record FixedEventResponse(
        Long id,
        String title,
        String note,
        RecurrenceType recurrenceType,
        Integer dayOfWeek,
        LocalTime startTime,
        LocalTime endTime,
        Instant startAt,
        Instant endAt,
        LocalDate effectiveFrom,
        LocalDate effectiveUntil,
        @ArraySchema(schema = @Schema(allowableValues = {"SESSION_AFFECTED", "EVENT_OVERLAP"})) List<String> warnings,
        Instant createdAt,
        Instant updatedAt,
        String timeZone,
        String location,
        String url,
        RecurrenceRule rule,
        OverlapCheck overlapCheck,
        Integer droppedExceptions,
        Long pastSeriesId
) {

    /** The range the overlap warnings looked at (half-open) and what was found. */
    public record OverlapCheck(Instant checkedFrom, Instant checkedUntil, int overlappingOccurrences) {
    }

    /** The shape without E1 additions (kept for callers that build a response by hand). */
    public FixedEventResponse(Long id, String title, String note, RecurrenceType recurrenceType, Integer dayOfWeek,
                              LocalTime startTime, LocalTime endTime, Instant startAt, Instant endAt,
                              LocalDate effectiveFrom, LocalDate effectiveUntil, List<String> warnings,
                              Instant createdAt, Instant updatedAt) {
        this(id, title, note, recurrenceType, dayOfWeek, startTime, endTime, startAt, endAt, effectiveFrom,
                effectiveUntil, warnings, createdAt, updatedAt, null, null, null, null, null, null, null);
    }
}
