package group16.webapp.modules.ai.client;

import java.util.Map;

/**
 * Used when Gemini is not configured ({@code GEMINI_API_KEY} missing, empty or only whitespace). The application
 * still starts; every call fails with {@link AiNotConfiguredException} ({@code AI_UNAVAILABLE}) without sending
 * any HTTP request. There is no runtime fake (TV1 2026-11-29, replaces C-4).
 */
public class UnconfiguredAiClient implements AiClient {

    @Override
    public AiResponse generateJson(String prompt, Map<String, Object> responseJsonSchema) {
        throw new AiNotConfiguredException();
    }
}
