package group16.webapp.modules.ai.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.client.AssistantIntentJsonSchema.Intent;
import group16.webapp.modules.ai.dto.PartOfDay;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The provider's chat answer is validated strictly; any violation is 503 AI_UNAVAILABLE. */
class AssistantIntentValidatorTests {

	private static final LocalDate TODAY = LocalDate.of(2026, 12, 3);

	private final AssistantIntentValidator validator = new AssistantIntentValidator(new TaskDraftValidator());

	@Test
	void freeTimeWithAllParameters() {
		AssistantIntent intent = validator.validate(
				"{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2026-12-04\",\"partOfDay\":\"EVENING\",\"durationMinutes\":45}",
				TODAY);
		assertThat(intent.intent()).isEqualTo(Intent.FIND_FREE_TIME);
		assertThat(intent.date()).isEqualTo(LocalDate.of(2026, 12, 4));
		assertThat(intent.partOfDay()).isEqualTo(PartOfDay.EVENING);
		assertThat(intent.durationMinutes()).isEqualTo(45);
		assertThat(intent.draft()).isNull();
	}

	@Test
	void createTaskValidatesTheDraftWithTheTaskDraftRules() {
		AssistantIntent intent = validator.validate("{\"intent\":\"CREATE_TASK\",\"reply\":\"Đã soạn bản nháp.\","
				+ "\"draft\":{\"title\":\" Làm slide \",\"estimatedDurationMinutes\":30,\"estimatedDurationGuessed\":false}}",
				TODAY);
		assertThat(intent.draft().title()).isEqualTo("Làm slide");
		assertThat(intent.draft().estimatedDurationMinutes()).isEqualTo(30);
		assertThat(intent.draft().estimatedDurationGuessed()).isFalse();
	}

	@Test
	void replyOfExactly1500CodePointsIsAcceptedAnd1501IsNot() {
		String max = "😀".repeat(1500);
		assertThat(validator.validate("{\"intent\":\"ADVICE\",\"reply\":\"" + max + "\"}", TODAY).reply())
				.isEqualTo(max);
		assertInvalid("{\"intent\":\"ADVICE\",\"reply\":\"" + max + "a\"}");
	}

	@ParameterizedTest
	@ValueSource(strings = {
			"", "not json", "[]", "{}", "{\"intent\":\"ADVICE\",\"reply\":\"ok\"} {}",
			"{\"intent\":\"DELETE_ALL\"}",
			"{\"intent\":\"ADVICE\"}",
			"{\"intent\":\"CLARIFY\",\"reply\":\"   \"}",
			"{\"intent\":\"ADVICE\",\"reply\":7}",
			"{\"intent\":\"ADVICE\",\"reply\":\"ok\",\"extra\":1}",
			"{\"intent\":\"ADVICE\",\"reply\":null}",
			"{\"intent\":\"CREATE_TASK\",\"reply\":\"ok\"}",
			"{\"intent\":\"CREATE_TASK\",\"draft\":{\"title\":\"x\",\"estimatedDurationMinutes\":30}}",
			"{\"intent\":\"CREATE_TASK\",\"draft\":\"x\"}",
			"{\"intent\":\"FIND_FREE_TIME\",\"date\":\"04/12/2026\"}",
			"{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2028-12-04\"}",
			"{\"intent\":\"FIND_FREE_TIME\",\"partOfDay\":\"NIGHT\"}",
			"{\"intent\":\"FIND_FREE_TIME\",\"durationMinutes\":0}",
			"{\"intent\":\"FIND_FREE_TIME\",\"durationMinutes\":1441}",
			"{\"intent\":\"FIND_FREE_TIME\",\"durationMinutes\":\"45\"}",
			"{\"intent\":\"FIND_FREE_TIME\",\"durationMinutes\":45.5}"})
	void invalidAnswersAre503(String json) {
		assertInvalid(json);
	}

	private void assertInvalid(String json) {
		assertThatThrownBy(() -> validator.validate(json, TODAY))
				.isInstanceOfSatisfying(AppException.class,
						ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.AI_UNAVAILABLE));
	}
}
