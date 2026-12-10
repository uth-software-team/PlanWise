package group16.webapp.modules.ai.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.dto.TaskDraftResponse;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskLimits;
import group16.webapp.modules.task.api.TaskPriority;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Validates the provider's answer on the raw JSON tree before any {@link TaskDraftResponse} exists, so nothing is
 * coerced (no "180" to 180, no 180.0 to 180) and no unknown field is silently dropped. Any violation is
 * {@code AI_UNAVAILABLE} (503): unknown field, explicit null, wrong type, unknown enum name, value out of range,
 * trailing tokens, or only one of estimatedDurationMinutes / estimatedDurationGuessed. Absent fields stay absent.
 * Field rules match POST /v1/tasks: title not blank and at most 255 chars on the raw value, then trimmed like
 * TaskService; duration an int from 1 to 1440 (TaskLimits); deadline an ISO-8601 date-time with offset (a past deadline is allowed,
 * the user reviews the draft).
 */
@Component
public class TaskDraftValidator {

    static final int TITLE_MAX_LENGTH = 255;

    private static final Logger log = LoggerFactory.getLogger(TaskDraftValidator.class);

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    private static final String TITLE = "title";
    private static final String DEADLINE = "deadline";
    private static final String PRIORITY = "priority";
    private static final String CATEGORY = "category";
    private static final String DURATION = "estimatedDurationMinutes";
    private static final String GUESSED = "estimatedDurationGuessed";
    private static final Set<String> FIELDS = Set.of(TITLE, DEADLINE, PRIORITY, CATEGORY, DURATION, GUESSED);

    private static final Set<String> PRIORITIES = names(TaskPriority.values());
    private static final Set<String> CATEGORIES = names(TaskCategory.values());

    /** @throws AppException {@code AI_UNAVAILABLE} when the answer breaks any rule above */
    public TaskDraftResponse validate(String jsonText) {
        JsonNode root = read(jsonText);
        if (!root.isObject()) {
            throw invalid("not_object");
        }
        for (Map.Entry<String, JsonNode> property : root.properties()) {
            if (!FIELDS.contains(property.getKey())) {
                throw invalid("unknown_field");
            }
            if (property.getValue().isNull()) {
                throw invalid("explicit_null");
            }
        }
        Integer duration = duration(root.get(DURATION));
        Boolean guessed = guessed(root.get(GUESSED));
        if ((duration == null) != (guessed == null)) {
            throw invalid("duration_without_flag");
        }
        return new TaskDraftResponse(
                title(root.get(TITLE)),
                deadline(root.get(DEADLINE)),
                enumName(root.get(PRIORITY), PRIORITIES, "priority"),
                enumName(root.get(CATEGORY), CATEGORIES, "category"),
                duration,
                guessed);
    }

    private static JsonNode read(String jsonText) {
        if (jsonText == null) {
            throw invalid("not_json");
        }
        try {
            return JSON.readTree(jsonText);
        } catch (JacksonException ex) {
            throw invalid("not_json");
        }
    }

    private static String title(JsonNode node) {
        if (node == null) {
            return null;
        }
        if (!node.isString()) {
            throw invalid("title_type");
        }
        String raw = node.stringValue();
        if (raw.isBlank() || raw.length() > TITLE_MAX_LENGTH) {
            throw invalid("title_value");
        }
        return raw.trim();
    }

    private static Instant deadline(JsonNode node) {
        if (node == null) {
            return null;
        }
        if (!node.isString()) {
            throw invalid("deadline_type");
        }
        try {
            return OffsetDateTime.parse(node.stringValue()).toInstant();
        } catch (DateTimeParseException ex) {
            throw invalid("deadline_value");
        }
    }

    private static String enumName(JsonNode node, Set<String> allowed, String field) {
        if (node == null) {
            return null;
        }
        if (!node.isString()) {
            throw invalid(field + "_type");
        }
        if (!allowed.contains(node.stringValue())) {
            throw invalid(field + "_value");
        }
        return node.stringValue();
    }

    private static Integer duration(JsonNode node) {
        if (node == null) {
            return null;
        }
        if (!node.isIntegralNumber() || !node.canConvertToInt()) {
            throw invalid("duration_type");
        }
        if (node.intValue() <= 0 || node.intValue() > TaskLimits.ESTIMATED_DURATION_MAX_MINUTES) {
            throw invalid("duration_value");
        }
        return node.intValue();
    }

    private static Boolean guessed(JsonNode node) {
        if (node == null) {
            return null;
        }
        if (!node.isBoolean()) {
            throw invalid("flag_type");
        }
        return node.booleanValue();
    }

    private static Set<String> names(Enum<?>[] values) {
        return Arrays.stream(values).map(Enum::name).collect(Collectors.toUnmodifiableSet());
    }

    /** Logs only the rule that failed, never the provider text. */
    private static AppException invalid(String reason) {
        log.warn("AI task draft rejected: {}", reason);
        return new AppException(ErrorCode.AI_UNAVAILABLE);
    }
}
