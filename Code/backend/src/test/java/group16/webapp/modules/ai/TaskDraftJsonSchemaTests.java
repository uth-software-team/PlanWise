package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.ai.client.TaskDraftJsonSchema;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * AI-01 K1 / AI-02: the provider schema has the six optional TaskDraftResponse fields (no source, no required) plus
 * the two agreed constraints.
 */
class TaskDraftJsonSchemaTests {

	private static final JsonMapper JSON = JsonMapper.builder().build();

	@Test
	void k1SchemaIsTheSixOptionalDraftFieldsWithMinimumAndNoExtraProperties() {
		String expected = """
				{
				  "type": "object",
				  "properties": {
				    "title": { "type": "string" },
				    "deadline": { "type": "string", "format": "date-time" },
				    "priority": { "type": "string", "enum": ["LOW", "MEDIUM", "HIGH", "URGENT"] },
				    "category": { "type": "string", "enum": ["STUDY", "WORK", "PERSONAL", "PROJECT", "OTHER"] },
				    "estimatedDurationMinutes": { "type": "integer", "minimum": 1, "maximum": 1440 },
				    "estimatedDurationGuessed": { "type": "boolean" }
				  },
				  "additionalProperties": false
				}
				""";

		JsonNode actual = JSON.valueToTree(TaskDraftJsonSchema.SCHEMA);
		assertThat(actual).isEqualTo(JSON.readTree(expected));
		assertThat(TaskDraftJsonSchema.SCHEMA).doesNotContainKey("required");
	}
}
