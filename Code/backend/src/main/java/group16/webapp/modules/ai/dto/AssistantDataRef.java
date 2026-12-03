package group16.webapp.modules.ai.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

import java.time.LocalDate;

/**
 * What a DATA answer was about, without its content: the only part of a DATA answer that is sent back. The AI sees
 * these fields (never titles, times or ids) so it can follow up ("Còn buổi sáng?").
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AssistantDataRef(
        @NotNull AssistantTopic topic,
        LocalDate date,
        PartOfDay partOfDay,
        @Min(1) @Max(AssistantLimits.DURATION_MAX_MINUTES) Integer durationMinutes
) {
}
