package group16.webapp.modules.schedule.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;

import java.util.List;

/**
 * Confirms a PROPOSED batch (design doc ConfirmRequest, BR-11). {@code version} is the batch version.
 *
 * <p>E2: {@code sessionIds} is the set of draft sessions the user chose. Absent (null) keeps the legacy meaning "confirm
 * the whole batch"; an explicit empty list is 400 INVALID_INPUT and never means "all". Every id must belong to this
 * draft (404 otherwise). Draft sessions that are not chosen are CANCELLED with reason NOT_SELECTED and the draft is
 * CONFIRMED: their task time stays unscheduled, because only CONFIRMED and COMPLETED sessions use up a task's time.
 *
 * <p>{@code replacements} names, for a chosen draft session, the future CONFIRMED session of the same task it replaces,
 * with the version the user saw in the preview. Nothing else is ever replaced; a suggestion or a refreshed draft alone
 * never replaces a committed session. Replacements need an explicit {@code sessionIds}.
 */
public record ConfirmRequest(
        @NotNull @PositiveOrZero Integer version,
        List<@NotNull Long> sessionIds,
        List<@NotNull @Valid Replacement> replacements
) {

    /** Legacy shape: confirm the whole batch. */
    public ConfirmRequest(Integer version) {
        this(version, null, null);
    }

    /** One chosen draft session replaces one committed session. */
    public record Replacement(
            @NotNull Long proposedSessionId,
            @NotNull Long replacesSessionId,
            @NotNull @PositiveOrZero Integer replacesSessionVersion
    ) {
    }
}
