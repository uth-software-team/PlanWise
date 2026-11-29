package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.ai.dto.TaskParseRequest;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.validation.ValidatorFactory;
import java.util.Set;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/** AI-02 contract (PR-A): the text limit counts Unicode code points, not UTF-16 chars (an emoji is one). */
class TaskParseRequestValidationTests {

	private static final String EMOJI = "😀";

	private static ValidatorFactory factory;
	private static Validator validator;

	@BeforeAll
	static void createValidator() {
		factory = Validation.buildDefaultValidatorFactory();
		validator = factory.getValidator();
	}

	@AfterAll
	static void closeValidator() {
		factory.close();
	}

	@Test
	void thousandCodePointsWithAnEmojiAreValidAlthoughTheyAre1001Chars() {
		String text = "a".repeat(999) + EMOJI;

		assertThat(text).hasSize(1001);
		assertThat(text.codePointCount(0, text.length())).isEqualTo(1000);
		assertThat(validator.validate(new TaskParseRequest(text))).isEmpty();
	}

	@Test
	void thousandAndOneCodePointsAreRejectedOnText() {
		Set<ConstraintViolation<TaskParseRequest>> violations =
				validator.validate(new TaskParseRequest("a".repeat(1000) + EMOJI));

		assertThat(violations).singleElement()
				.satisfies(v -> assertThat(v.getPropertyPath().toString()).isEqualTo("text"));
	}

	@Test
	void plainThousandIsValidAndThousandAndOneIsRejected() {
		assertThat(validator.validate(new TaskParseRequest("a".repeat(1000)))).isEmpty();
		assertThat(validator.validate(new TaskParseRequest("a".repeat(1001)))).hasSize(1);
	}
}
