package group16.webapp.modules.availability.dto;

import group16.webapp.modules.availability.api.EditScope;
import group16.webapp.modules.availability.api.RecurrenceType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;

/**
 * Personal event (design doc FixedEventDTO; E2; E1 metadata and custom recurrence).
 * <ul>
 *   <li>ONCE requires startAt and endAt (may cross midnight).</li>
 *   <li>WEEKLY requires dayOfWeek (ISO 1-7), startTime and endTime (one day); effectiveFrom/effectiveUntil are optional.</li>
 *   <li>CUSTOM requires startAt and endAt of the first occurrence (at most 24 hours) and {@code rule}; {@code timeZone}
 *       (IANA, default: the caller's timezone) is the zone whose wall-clock time the series keeps.</li>
 * </ul>
 * {@code location} and {@code url} (http/https) are optional metadata; the description is {@code note}.
 * {@code scope} and {@code occurrenceKey} apply to PUT only: absent scope is ALL; THIS_ONLY and THIS_AND_FOLLOWING
 * need the {@code occurrenceKey} of an occurrence of a recurring event (404 when it is not one).
 * Required fields, fields of the other recurrence type (400 INVALID_INPUT, data = { field: message }) and ordering
 * (start &lt; end, 400 INVALID_TIME_RANGE) are checked by the service (AV-03, BUG-06).
 */
public record FixedEventRequest(
        @NotBlank @Size(max = 255) String title,
        String note,
        @NotNull RecurrenceType recurrenceType,
        @Min(1) @Max(7) Integer dayOfWeek,
        LocalTime startTime,
        LocalTime endTime,
        Instant startAt,
        Instant endAt,
        LocalDate effectiveFrom,
        LocalDate effectiveUntil,
        @Size(max = 64) String timeZone,
        @Size(max = 255) String location,
        @Size(max = 2048) String url,
        @Valid RecurrenceRule rule,
        EditScope scope,
        @Size(max = 64) String occurrenceKey
) {
    /** The pre-E1 shape: no metadata, no custom rule, whole-event scope. */
    public FixedEventRequest(String title, String note, RecurrenceType recurrenceType, Integer dayOfWeek,
                             LocalTime startTime, LocalTime endTime, Instant startAt, Instant endAt,
                             LocalDate effectiveFrom, LocalDate effectiveUntil) {
        this(title, note, recurrenceType, dayOfWeek, startTime, endTime, startAt, endAt, effectiveFrom,
                effectiveUntil, null, null, null, null, null, null);
    }
}
