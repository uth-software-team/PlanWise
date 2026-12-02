package group16.webapp.modules.groupevent.dto;

import group16.webapp.modules.group.dto.CommonTimesResponse.Status;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;

/**
 * Create a group event from a reviewed slot (current LEADER only). {@code expectedAvailability} is the public result
 * the Leader reviewed, one entry per invitee; it is checked again against the current roster and availability. A
 * partial result (some invitee UNCONFIRMED) is sent only with {@code confirmPartial = true} for that exact result.
 * The same {@code idempotencyKey} with the same request returns the original event; with a different request it is
 * rejected.
 */
public record GroupEventCreateRequest(
        @NotBlank @Size(max = TITLE_MAX) String title,
        @Size(max = DESCRIPTION_MAX) String description,
        @Size(max = URL_MAX) String url,
        @NotNull Instant startAt,
        @NotNull Instant endAt,
        @NotEmpty List<@NotNull Long> inviteeIds,
        @NotBlank @Size(min = KEY_MIN, max = KEY_MAX) String idempotencyKey,
        @NotEmpty List<@NotNull @Valid ExpectedParticipant> expectedAvailability,
        Boolean confirmPartial
) {

    public static final int TITLE_MAX = 120;
    public static final int DESCRIPTION_MAX = 2000;
    public static final int URL_MAX = 2048;
    public static final int KEY_MIN = 16;
    public static final int KEY_MAX = 64;
    public static final int MIN_MINUTES = 15;
    public static final int MAX_MINUTES = 480;

    public record ExpectedParticipant(@NotNull Long userId, @NotNull Status status) {
    }
}
