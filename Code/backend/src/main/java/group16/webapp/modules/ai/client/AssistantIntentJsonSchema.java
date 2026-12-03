package group16.webapp.modules.ai.client;

import group16.webapp.modules.ai.dto.AssistantLimits;
import group16.webapp.modules.ai.dto.PartOfDay;

import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * JSON schema sent to Gemini for one assistant chat turn: the intent, its parameters, a reply (advice and
 * clarifying questions only) and a task draft ({@link TaskDraftJsonSchema}). The provider may ignore schema keywords,
 * so {@code AssistantIntentValidator} validates every field again.
 */
public final class AssistantIntentJsonSchema {

    /** What the user asks for in the latest message. */
    public enum Intent {
        ADVICE,
        CLARIFY,
        LIST_TODAY,
        PRIORITIZE,
        FIND_FREE_TIME,
        CREATE_TASK
    }

    public static final Map<String, Object> SCHEMA = build();

    private AssistantIntentJsonSchema() {
    }

    private static Map<String, Object> build() {
        Map<String, Object> properties = new LinkedHashMap<>();
        properties.put("intent", Map.of("type", "string", "enum", names(Intent.values())));
        properties.put("reply", Map.of("type", "string", "maxLength", AssistantLimits.ADVICE_TEXT_MAX));
        properties.put("date", Map.of("type", "string", "format", "date"));
        properties.put("partOfDay", Map.of("type", "string", "enum", names(PartOfDay.values())));
        properties.put("durationMinutes", Map.of("type", "integer", "minimum", 1,
                "maximum", AssistantLimits.DURATION_MAX_MINUTES));
        properties.put("draft", TaskDraftJsonSchema.SCHEMA);

        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("type", "object");
        schema.put("properties", Collections.unmodifiableMap(properties));
        schema.put("required", List.of("intent"));
        schema.put("additionalProperties", false);
        return Collections.unmodifiableMap(schema);
    }

    private static List<String> names(Enum<?>[] values) {
        return Arrays.stream(values).map(Enum::name).toList();
    }
}
