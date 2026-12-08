package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.dto.TaskDraftResponse;
import group16.webapp.modules.ai.service.TaskDraftValidator;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** AI-02: rules applied to the raw provider JSON before a TaskDraftResponse is built. */
class TaskDraftValidatorTests {

	private final TaskDraftValidator validator = new TaskDraftValidator();

	private void assertRejected(String json) {
		assertThatThrownBy(() -> validator.validate(json))
				.isInstanceOfSatisfying(AppException.class,
						ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.AI_UNAVAILABLE));
	}

	@Test
	void fullDraftIsAccepted() {
		TaskDraftResponse draft = validator.validate("""
				{"title":"Ôn thi Cơ sở dữ liệu","deadline":"2026-12-04T00:00:00+07:00","priority":"HIGH",
				 "category":"STUDY","estimatedDurationMinutes":180,"estimatedDurationGuessed":false}""");

		assertThat(draft).isEqualTo(new TaskDraftResponse("Ôn thi Cơ sở dữ liệu",
				Instant.parse("2026-12-03T17:00:00Z"), "HIGH", "STUDY", 180, false));
	}

	@Test
	void emptyObjectIsAnEmptyDraft() {
		assertThat(validator.validate("{}")).isEqualTo(new TaskDraftResponse(null, null, null, null, null, null));
	}

	@Test
	void estimatedDurationWithFlagTrueIsAccepted() {
		assertThat(validator.validate("{\"estimatedDurationMinutes\":45,\"estimatedDurationGuessed\":true}"))
				.isEqualTo(new TaskDraftResponse(null, null, null, null, 45, true));
	}

	// ---- structure ----

	@ParameterizedTest
	@ValueSource(strings = {"[]", "\"text\"", "42", "null", "not json", "{\"title\":\"a\"", ""})
	void nonObjectOrInvalidJsonIsRejected(String json) {
		assertRejected(json);
	}

	@Test
	void nullTextIsRejected() {
		assertRejected(null);
	}

	@Test
	void trailingTokensAreRejected() {
		assertRejected("{\"title\":\"a\"} {\"title\":\"b\"}");
		assertRejected("{\"title\":\"a\"} x");
	}

	@ParameterizedTest
	@ValueSource(strings = {"{\"source\":\"GEMINI\"}", "{\"title\":\"a\",\"notes\":\"x\"}", "{\"Title\":\"a\"}"})
	void unknownFieldsAreRejected(String json) {
		assertRejected(json);
	}

	@ParameterizedTest
	@ValueSource(strings = {"title", "deadline", "priority", "category"})
	void explicitNullIsRejected(String field) {
		assertRejected("{\"" + field + "\":null}");
	}

	@Test
	void explicitNullDurationOrFlagIsRejected() {
		assertRejected("{\"estimatedDurationMinutes\":null,\"estimatedDurationGuessed\":null}");
		assertRejected("{\"estimatedDurationMinutes\":30,\"estimatedDurationGuessed\":null}");
	}

	// ---- title ----

	@Test
	void titleIsTrimmedAfterTheRawChecks() {
		assertThat(validator.validate("{\"title\":\"  Viết báo cáo  \"}").title()).isEqualTo("Viết báo cáo");
	}

	@Test
	void titleOf255RawCharsIsAcceptedAnd256IsRejected() {
		assertThat(validator.validate("{\"title\":\"" + "a".repeat(255) + "\"}").title()).hasSize(255);
		assertRejected("{\"title\":\"" + "a".repeat(256) + "\"}");
	}

	@Test
	void titleLimitAppliesToTheRawValueBeforeTrimming() {
		assertRejected("{\"title\":\" " + "a".repeat(255) + "\"}");
	}

	@ParameterizedTest
	@ValueSource(strings = {"\"\"", "\"   \"", "\"\\t\\n\"", "12", "true", "[\"a\"]", "{}"})
	void blankOrNonStringTitleIsRejected(String value) {
		assertRejected("{\"title\":" + value + "}");
	}

	// ---- deadline ----

	@Test
	void pastDeadlineIsAllowed() {
		assertThat(validator.validate("{\"deadline\":\"2020-01-01T08:00:00Z\"}").deadline())
				.isEqualTo(Instant.parse("2020-01-01T08:00:00Z"));
	}

	@ParameterizedTest
	@ValueSource(strings = {"\"2026-12-04T00:00:00\"", "\"2026-12-04\"", "\"next Friday\"", "\"\"", "1764835200",
			"true"})
	void deadlineWithoutOffsetOrNotADateTimeIsRejected(String value) {
		assertRejected("{\"deadline\":" + value + "}");
	}

	// ---- enums ----

	@Test
	void everyPriorityAndCategoryNameIsAccepted() {
		for (String priority : new String[] {"LOW", "MEDIUM", "HIGH", "URGENT"}) {
			assertThat(validator.validate("{\"priority\":\"" + priority + "\"}").priority()).isEqualTo(priority);
		}
		for (String category : new String[] {"STUDY", "WORK", "PERSONAL", "PROJECT", "OTHER"}) {
			assertThat(validator.validate("{\"category\":\"" + category + "\"}").category()).isEqualTo(category);
		}
	}

	@ParameterizedTest
	@ValueSource(strings = {"\"high\"", "\"Highest\"", "\" HIGH\"", "\"\"", "3", "true"})
	void wrongPriorityIsRejected(String value) {
		assertRejected("{\"priority\":" + value + "}");
	}

	@ParameterizedTest
	@ValueSource(strings = {"\"study\"", "\"SCHOOL\"", "\"\"", "1"})
	void wrongCategoryIsRejected(String value) {
		assertRejected("{\"category\":" + value + "}");
	}

	// ---- duration and flag ----

	@ParameterizedTest
	@ValueSource(ints = {1, 1440})
	void durationsFrom1To1440AreAccepted(int minutes) {
		assertThat(validator.validate("{\"estimatedDurationMinutes\":" + minutes + ",\"estimatedDurationGuessed\":false}")
				.estimatedDurationMinutes()).isEqualTo(minutes);
	}

	@ParameterizedTest
	@ValueSource(strings = {"0", "-5", "1441", "2147483647", "2147483648", "180.0", "180.5", "\"180\"", "true", "1e2"})
	void outOfRangeNonIntOrNonIntegralDurationIsRejected(String value) {
		assertRejected("{\"estimatedDurationMinutes\":" + value + ",\"estimatedDurationGuessed\":false}");
	}

	@ParameterizedTest
	@ValueSource(strings = {"\"true\"", "1", "0", "\"false\""})
	void nonBooleanFlagIsRejected(String value) {
		assertRejected("{\"estimatedDurationMinutes\":30,\"estimatedDurationGuessed\":" + value + "}");
	}

	@Test
	void durationWithoutFlagOrFlagWithoutDurationIsRejected() {
		assertRejected("{\"estimatedDurationMinutes\":30}");
		assertRejected("{\"estimatedDurationGuessed\":true}");
		assertRejected("{\"estimatedDurationGuessed\":false}");
	}
}
