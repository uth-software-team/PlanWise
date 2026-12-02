package group16.webapp.modules.ai.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;

/**
 * Free text to turn into a task draft (design doc ParseRequest). Only this text is sent to the AI provider.
 * At most {@value #MAX_TEXT_CODE_POINTS} Unicode code points (an emoji counts as one).
 */
public record TaskParseRequest(
        @NotBlank
        @MaxCodePoints(TaskParseRequest.MAX_TEXT_CODE_POINTS)
        @Schema(maxLength = TaskParseRequest.MAX_TEXT_CODE_POINTS)
        String text
) {

    public static final int MAX_TEXT_CODE_POINTS = 1000;
}
