package group16.webapp.modules.availability.dto;

import group16.webapp.modules.availability.api.RecurrenceType;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;

/**
 * Fixed event (design doc FixedEventDTO; E2). ONCE requires startAt and endAt (may cross midnight). WEEKLY
 * requires dayOfWeek (ISO 1-7), startTime and endTime (one day). effectiveFrom/effectiveUntil are optional dates.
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
        LocalDate effectiveUntil
) {
}
