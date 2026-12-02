package group16.webapp.modules.ai.client;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;

/**
 * Thrown by {@link UnconfiguredAiClient} when Gemini is not configured ({@code GEMINI_API_KEY} missing or blank).
 * Carries {@link ErrorCode#AI_UNAVAILABLE} like every other provider failure, but its own type tells the caller
 * that no provider request was sent.
 */
public class AiNotConfiguredException extends AppException {

    public AiNotConfiguredException() {
        super(ErrorCode.AI_UNAVAILABLE);
    }
}
