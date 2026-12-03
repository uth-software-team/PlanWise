package group16.webapp.modules.ai.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.client.AssistantIntentJsonSchema.Intent;
import group16.webapp.modules.ai.dto.AssistantLimits;
import group16.webapp.modules.ai.dto.PartOfDay;
import group16.webapp.modules.ai.dto.TaskDraftResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Validates the provider's chat answer on the raw JSON tree (same strictness as {@link TaskDraftValidator}): unknown
 * field, explicit null, wrong type, unknown enum name, out-of-range value or trailing tokens is {@code AI_UNAVAILABLE}
 * (503). {@code reply} is required for ADVICE and CLARIFY and is at most {@value AssistantLimits#ADVICE_TEXT_MAX} code
 * points (never cut: a cut answer could drop steps); a draft is required for CREATE_TASK and validated by
 * {@link TaskDraftValidator}; {@code date} must be within one year of today. Only the failed rule is logged.
 */
@Component
public class AssistantIntentValidator {

    private static final Logger log = LoggerFactory.getLogger(AssistantIntentValidator.class);

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    private static final Set<String> FIELDS = Set.of("intent", "reply", "date", "partOfDay", "durationMinutes", "draft");
    private static final Set<String> INTENTS = names(Intent.values());
    private static final Set<String> PARTS = names(PartOfDay.values());

    private final TaskDraftValidator draftValidator;

    public AssistantIntentValidator(TaskDraftValidator draftValidator) {
        this.draftValidator = draftValidator;
    }

    AssistantIntent validate(String jsonText, LocalDate today) {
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
        Intent intent = intent(root.get("intent"));
        String reply = reply(root.get("reply"));
        if ((intent == Intent.ADVICE || intent == Intent.CLARIFY) && reply == null) {
            throw invalid("reply_missing");
        }
        TaskDraftResponse draft = null;
        if (intent == Intent.CREATE_TASK) {
            JsonNode draftNode = root.get("draft");
            if (draftNode == null || !draftNode.isObject()) {
                throw invalid("draft_missing");
            }
            draft = draftValidator.validate(draftNode.toString());
        }
        return new AssistantIntent(intent, reply, date(root.get("date"), today), part(root.get("partOfDay")),
                duration(root.get("durationMinutes")), draft);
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

    private static Intent intent(JsonNode node) {
        if (node == null) {
            throw invalid("intent_missing");
        }
        if (!node.isString() || !INTENTS.contains(node.stringValue())) {
            throw invalid("intent_value");
        }
        return Intent.valueOf(node.stringValue());
    }

    private static String reply(JsonNode node) {
        if (node == null) {
            return null;
        }
        if (!node.isString()) {
            throw invalid("reply_type");
        }
        String text = node.stringValue().strip();
        if (text.isEmpty()) {
            throw invalid("reply_blank");
        }
        if (text.codePointCount(0, text.length()) > AssistantLimits.ADVICE_TEXT_MAX) {
            throw invalid("reply_too_long");
        }
        return text;
    }

    private static LocalDate date(JsonNode node, LocalDate today) {
        if (node == null) {
            return null;
        }
        if (!node.isString()) {
            throw invalid("date_type");
        }
        LocalDate date;
        try {
            date = LocalDate.parse(node.stringValue());
        } catch (DateTimeParseException ex) {
            throw invalid("date_value");
        }
        if (date.isBefore(today.minusYears(1)) || date.isAfter(today.plusYears(1))) {
            throw invalid("date_range");
        }
        return date;
    }

    private static PartOfDay part(JsonNode node) {
        if (node == null) {
            return null;
        }
        if (!node.isString() || !PARTS.contains(node.stringValue())) {
            throw invalid("part_value");
        }
        return PartOfDay.valueOf(node.stringValue());
    }

    private static Integer duration(JsonNode node) {
        if (node == null) {
            return null;
        }
        if (!node.isIntegralNumber() || !node.canConvertToInt()) {
            throw invalid("duration_type");
        }
        int minutes = node.intValue();
        if (minutes < 1 || minutes > AssistantLimits.DURATION_MAX_MINUTES) {
            throw invalid("duration_value");
        }
        return minutes;
    }

    private static Set<String> names(Enum<?>[] values) {
        return Arrays.stream(values).map(Enum::name).collect(Collectors.toUnmodifiableSet());
    }

    private static AppException invalid(String reason) {
        log.warn("AI assistant answer rejected: {}", reason);
        return new AppException(ErrorCode.AI_UNAVAILABLE);
    }
}
