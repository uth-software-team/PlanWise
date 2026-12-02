package group16.webapp.modules.schedule.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;

/** Explicit completion of one CONFIRMED session; {@code version} is the session version last read. */
public record SessionCompleteRequest(
        @NotNull @PositiveOrZero Integer version
) {
}
