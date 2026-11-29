package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.UnconfiguredAiClient;
import group16.webapp.modules.ai.entity.AiRequestLog;
import group16.webapp.modules.ai.repository.AiRequestLogRepository;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

/**
 * AI-02 contract with the real beans of the test profile: Gemini is not configured there, so the application
 * uses {@link UnconfiguredAiClient} (no mock). Valid requests are 503 AI_UNAVAILABLE with one audit row
 * AI_NOT_CONFIGURED / 0 tokens; invalid input, anonymous callers and missing or inactive accounts never reach
 * the AI and write no audit row. Also checks the OpenAPI contract of #71.
 */
class AiControllerContractTests extends AuthenticatedMvcTest {

	private static final String PARSE = "/v1/ai/tasks/parse";
	private static final String EMOJI = "😀";
	private static final String CALLER_EMAIL = "caller@example.com";

	@Autowired
	AiClient aiClient;

	@Autowired
	AiRequestLogRepository logRepository;

	@Autowired
	UserRepository userRepository;

	private static String textBody(String text) {
		return "{\"text\":\"" + text + "\"}";
	}

	@BeforeEach
	void clearAuditRows() {
		logRepository.deleteAll();
	}

	private Long callerId() {
		return userRepository.findByEmail(CALLER_EMAIL).map(User::getId).orElseThrow();
	}

	@Test
	void theTestProfileUsesTheRealUnconfiguredClient() {
		assertThat(aiClient).isInstanceOf(UnconfiguredAiClient.class);
	}

	@Test
	void validTextWithoutGeminiIs503AndOneNotConfiguredAuditRow() throws Exception {
		String text = "Ôn thi Cơ sở dữ liệu 3 tiếng trước thứ Sáu tuần sau, ưu tiên cao";

		callAuthenticated(HttpMethod.POST, PARSE, textBody(text))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.success").value(false))
				.andExpect(jsonPath("$.code").value("AI_UNAVAILABLE"));

		List<AiRequestLog> rows = logRepository.findAll();
		assertThat(rows).singleElement().satisfies(row -> {
			assertThat(row.getUserId()).isEqualTo(callerId());
			assertThat(row.getRequestType()).isEqualTo("TASK_PARSE");
			assertThat(row.isSuccess()).isFalse();
			assertThat(row.getErrorCode()).isEqualTo("AI_NOT_CONFIGURED");
			assertThat(row.getTokensUsed()).isZero();
			assertThat(row.getLatencyMs()).isGreaterThanOrEqualTo(0);
			assertThat(row.getPromptHash()).matches("[0-9a-f]{64}").doesNotContain(text);
			assertThat(row.getCreatedAt()).isNotNull();
		});
	}

	/** 999 x "a" + U+1F600 = 1000 code points (1001 UTF-16 chars): valid, so it reaches the (unconfigured) AI. */
	@Test
	void textOf1000CodePointsEndingInAnEmojiReachesTheAi() throws Exception {
		callAuthenticated(HttpMethod.POST, PARSE, textBody("a".repeat(999) + EMOJI))
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("AI_UNAVAILABLE"));

		assertThat(logRepository.count()).isEqualTo(1);
	}

	/** 1000 x "a" + U+1F600 = 1001 code points: rejected before the controller, no AI call, no audit row. */
	@Test
	void textOf1001CodePointsReturns400WithoutAudit() throws Exception {
		callAuthenticated(HttpMethod.POST, PARSE, textBody("a".repeat(1000) + EMOJI))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data.text").exists());

		assertThat(logRepository.count()).isZero();
	}

	@ParameterizedTest
	@ValueSource(strings = {"{}", "{\"text\":null}", "{\"text\":\"   \"}", "{\"text\":\"\\t\\n\"}"})
	void blankTextReturns400WithoutAudit(String body) throws Exception {
		callAuthenticated(HttpMethod.POST, PARSE, body)
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data.text").exists());

		assertThat(logRepository.count()).isZero();
	}

	@Test
	void anonymousCallReturns401WithoutAudit() throws Exception {
		callAnonymous(HttpMethod.POST, PARSE, textBody("Write the report"))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));

		assertThat(logRepository.count()).isZero();
	}

	@Test
	void inactiveAccountReturns401WithoutAudit() throws Exception {
		User caller = userRepository.findByEmail(CALLER_EMAIL).orElseThrow();
		caller.deactivate();
		userRepository.save(caller);

		callAuthenticated(HttpMethod.POST, PARSE, textBody("Write the report"))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));

		assertThat(logRepository.count()).isZero();
	}

	@Test
	void missingAccountReturns401WithoutAudit() throws Exception {
		userRepository.deleteAll();

		callAuthenticated(HttpMethod.POST, PARSE, textBody("Write the report"))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));

		assertThat(logRepository.count()).isZero();
	}

	@Test
	void openApiDocumentsParseEndpointAndDraftEnums() throws Exception {
		apiDocs()
				.andExpect(jsonPath("$.paths['/v1/ai/tasks/parse'].post.responses['200'].content['*/*'].schema['$ref']")
						.value("#/components/schemas/ApiResponseTaskDraftResponse"))
				.andExpect(jsonPath("$.components.schemas.TaskDraftResponse.properties.priority.enum")
						.value(contains("LOW", "MEDIUM", "HIGH", "URGENT")))
				.andExpect(jsonPath("$.components.schemas.TaskDraftResponse.properties.category.enum")
						.value(contains("STUDY", "WORK", "PERSONAL", "PROJECT", "OTHER")))
				.andExpect(jsonPath("$.components.schemas.TaskDraftResponse.properties.estimatedDurationGuessed.type")
						.value("boolean"))
				.andExpect(jsonPath("$.components.schemas.TaskDraftResponse.properties.source").doesNotExist())
				.andExpect(jsonPath("$.components.schemas.TaskDraftResponse.required").doesNotExist())
				.andExpect(jsonPath("$.components.schemas.TaskParseRequest.properties.text.maxLength").value(1000))
				.andExpect(jsonPath("$.components.schemas.TaskParseRequest.properties.text.minLength").value(1));
	}
}
