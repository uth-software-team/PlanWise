package group16.webapp.modules.ai.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.util.List;

/**
 * Conversation state returned by the backend each turn and sent back unchanged by the client. The AI gets every
 * field except {@code taskIds}. {@code taskIds} is only a hint for the backend (the tasks of the last agenda answer):
 * it is always intersected with the caller's currently eligible tasks, so a forged id is ignored.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AssistantContext(
        AssistantTopic topic,
        LocalDate date,
        PartOfDay partOfDay,
        @Min(1) @Max(AssistantLimits.DURATION_MAX_MINUTES) Integer durationMinutes,
        @Size(max = AssistantLimits.CONTEXT_TASK_IDS_MAX) List<@NotNull @Positive Long> taskIds
) {

    public static AssistantContext empty() {
        return new AssistantContext(null, null, null, null, null);
    }

    /** The same state with another topic (ADVICE, CLARIFY and task drafts keep the earlier parameters). */
    public AssistantContext withTopic(AssistantTopic newTopic) {
        return new AssistantContext(newTopic, date, partOfDay, durationMinutes, taskIds);
    }
}
