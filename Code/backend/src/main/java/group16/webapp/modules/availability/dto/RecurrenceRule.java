package group16.webapp.modules.availability.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

import java.time.LocalDate;
import java.util.List;

/**
 * Custom recurrence of a personal event (E1): every {@code interval} days, weeks or months. WEEK takes one or more ISO
 * weekdays (default: the weekday of the first occurrence); MONTH takes a day of the month or the n-th weekday of the
 * month ({@code nth} 1-5 or -1 = last), default: the day of the first occurrence. A day that a month does not have, and
 * a local time that does not exist (DST gap), skip that occurrence. The series ends never, on {@code until}
 * (inclusive, local date) or after {@code count} generated occurrences; deleting one occurrence never adds a make-up
 * one. Fields that do not belong to the chosen unit or end mode are 400 INVALID_INPUT.
 */
public record RecurrenceRule(
        Unit unit,
        @Min(1) @Max(366) Integer interval,
        List<@Min(1) @Max(7) Integer> weekdays,
        MonthMode monthMode,
        @Min(1) @Max(31) Integer monthDay,
        @Min(-1) @Max(5) Integer nth,
        @Min(1) @Max(7) Integer nthWeekday,
        EndMode endMode,
        LocalDate until,
        @Min(1) @Max(730) Integer count
) {
    public enum Unit { DAY, WEEK, MONTH }

    public enum MonthMode { DAY_OF_MONTH, NTH_WEEKDAY }

    public enum EndMode { NEVER, UNTIL, COUNT }
}
