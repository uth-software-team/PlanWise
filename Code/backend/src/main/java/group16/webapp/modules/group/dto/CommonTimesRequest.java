package group16.webapp.modules.group.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

/**
 * Group common-time lookup (read-only). Both dates are inclusive and interpreted in the caller's account timezone;
 * at most {@link #MAX_DAYS} calendar days. Duplicate participant ids count once. {@code preferredTime} is checked
 * exactly on every date of the range (never rounded); alternatives start on 15-minute steps. Daily windows limit the
 * alternatives only; {@code includeOutsideWindows} lifts that limit.
 */
public record CommonTimesRequest(
        @NotNull LocalDate startDate,
        @NotNull LocalDate endDate,
        @NotNull @Min(MIN_DURATION_MINUTES) @Max(MAX_DURATION_MINUTES) Integer durationMinutes,
        @NotEmpty List<@NotNull Long> participantIds,
        List<@NotNull Long> requiredParticipantIds,
        @Size(max = MAX_WINDOWS) List<@NotNull @Valid DailyWindow> dailyWindows,
        LocalTime preferredTime,
        LocalDate preferredDate,
        Boolean includeOutsideWindows,
        @Min(0) Integer exactPage,
        @Min(0) Integer alternativePage
) {

    public static final int MAX_DAYS = 30;
    public static final int MIN_DURATION_MINUTES = 15;
    public static final int MAX_DURATION_MINUTES = 480;
    public static final int MAX_WINDOWS = 5;

    /** A local-time window of one day, {@code [start, end)}; must not cross midnight. */
    public record DailyWindow(@NotNull LocalTime start, @NotNull LocalTime end) {
    }
}
