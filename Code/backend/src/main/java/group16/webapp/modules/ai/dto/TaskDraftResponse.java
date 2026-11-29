package group16.webapp.modules.ai.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;

/**
 * Editable task draft returned by the AI parser (design doc TaskDraftDTO); nothing is saved until the user
 * submits POST /v1/tasks. priority/category are strings until TK-01 publishes the task enums; the allowed
 * values are the design doc's TaskPriority/TaskCategory and must stay stable.
 *
 * <p>Rules for clients: a field the AI could not extract is absent from the JSON (never {@code null}), and the
 * user fills it in. {@code estimatedDurationMinutes} and {@code estimatedDurationGuessed} are present together or
 * absent together: {@code estimatedDurationGuessed} is {@code true} when the AI estimated the duration (UC-02 3a,
 * show it as an estimate) and {@code false} when the text stated it.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record TaskDraftResponse(
        String title,
        Instant deadline,
        @Schema(allowableValues = {"LOW", "MEDIUM", "HIGH", "URGENT"}) String priority,
        @Schema(allowableValues = {"STUDY", "WORK", "PERSONAL", "PROJECT", "OTHER"}) String category,
        Integer estimatedDurationMinutes,
        Boolean estimatedDurationGuessed
) {

    public TaskDraftResponse {
        if ((estimatedDurationMinutes == null) != (estimatedDurationGuessed == null)) {
            throw new IllegalArgumentException(
                    "estimatedDurationMinutes and estimatedDurationGuessed must be both present or both absent");
        }
    }
}
