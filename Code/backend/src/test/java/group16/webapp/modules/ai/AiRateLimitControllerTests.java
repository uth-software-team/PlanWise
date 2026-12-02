package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.common.ratelimit.RateLimiter;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.AiResponse;
import group16.webapp.modules.ai.repository.AiRequestLogRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

/** AI-03 limits through HTTP, with a small per-account limit in their own context (TV1 2026-12-02). */
@TestPropertySource(properties = {
		"app.ai.rate-limit.per-user-per-hour=2",
		"app.ai.rate-limit.global-per-minute=100"
})
class AiRateLimitControllerTests extends AuthenticatedMvcTest {

	private static final String PARSE = "/v1/ai/tasks/parse";
	private static final String BODY = "{\"text\":\"Viết báo cáo\"}";

	@MockitoBean
	AiClient aiClient;

	@Autowired
	RateLimiter rateLimiter;

	@Autowired
	AiRequestLogRepository logRepository;

	@BeforeEach
	void reset() {
		rateLimiter.reset();
		logRepository.deleteAll();
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse("{\"title\":\"Viết báo cáo\"}", 7));
	}

	@Test
	void thirdParseWithinAnHourIs429WithoutCallingTheProviderOrWritingAnAuditRow() throws Exception {
		callAuthenticated(HttpMethod.POST, PARSE, BODY).andExpect(status().isOk());
		callAuthenticated(HttpMethod.POST, PARSE, BODY).andExpect(status().isOk());

		callAuthenticated(HttpMethod.POST, PARSE, BODY)
				.andExpect(status().isTooManyRequests())
				.andExpect(jsonPath("$.success").value(false))
				.andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));

		verify(aiClient, times(2)).generateJson(anyString(), any());
		assertThat(logRepository.count()).isEqualTo(2);
	}

	@Test
	void invalidInputIsRejectedFirstAndDoesNotCount() throws Exception {
		callAuthenticated(HttpMethod.POST, PARSE, "{\"text\":\"   \"}").andExpect(status().isBadRequest());
		callAuthenticated(HttpMethod.POST, PARSE, "{\"text\":\"   \"}").andExpect(status().isBadRequest());
		callAuthenticated(HttpMethod.POST, PARSE, "{}").andExpect(status().isBadRequest());

		callAuthenticated(HttpMethod.POST, PARSE, BODY).andExpect(status().isOk());
		callAuthenticated(HttpMethod.POST, PARSE, BODY).andExpect(status().isOk());
	}
}
