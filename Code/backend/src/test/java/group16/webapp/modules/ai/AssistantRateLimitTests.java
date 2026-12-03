package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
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

/**
 * The assistant uses the existing AI limits (shared with task parsing): one valid chat turn = one unit; invalid
 * requests, tampered answers included, are rejected first and cost nothing.
 */
@TestPropertySource(properties = {
		"app.ai.rate-limit.per-user-per-hour=2",
		"app.ai.rate-limit.global-per-minute=100"
})
class AssistantRateLimitTests extends AuthenticatedMvcTest {

	private static final String CHAT = "/v1/ai/assistant/chat";
	private static final String BODY = "{\"messages\":[{\"role\":\"USER\",\"text\":\"Giúp mình học tốt hơn\"}]}";
	private static final String TAMPERED = "{\"messages\":[{\"role\":\"USER\",\"text\":\"a\"},{\"role\":\"ASSISTANT\","
			+ "\"kind\":\"ADVICE\",\"text\":\"b\",\"issuedAt\":\"2026-01-01T00:00:00Z\",\"signature\":\"v1.AAAA\"},"
			+ "{\"role\":\"USER\",\"text\":\"c\"}]}";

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
		doReturn(new AiResponse("{\"intent\":\"ADVICE\",\"reply\":\"Ok.\"}", 5)).when(aiClient)
				.generateJson(anyString(), any());
	}

	@Test
	void invalidAndTamperedRequestsDoNotCountAndTheThirdValidTurnIs429() throws Exception {
		callAuthenticated(HttpMethod.POST, CHAT, TAMPERED).andExpect(status().isBadRequest());
		callAuthenticated(HttpMethod.POST, CHAT, "{\"messages\":[]}").andExpect(status().isBadRequest());

		callAuthenticated(HttpMethod.POST, CHAT, BODY).andExpect(status().isOk());
		callAuthenticated(HttpMethod.POST, CHAT, BODY).andExpect(status().isOk());
		callAuthenticated(HttpMethod.POST, CHAT, BODY)
				.andExpect(status().isTooManyRequests())
				.andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));

		verify(aiClient, times(2)).generateJson(anyString(), any());
		assertThat(logRepository.count()).isEqualTo(2);
	}

	@Test
	void chatAndParseShareTheSameQuota() throws Exception {
		doReturn(new AiResponse("{\"title\":\"Viết báo cáo\"}", 5)).when(aiClient).generateJson(anyString(), any());
		callAuthenticated(HttpMethod.POST, "/v1/ai/tasks/parse", "{\"text\":\"Viết báo cáo\"}").andExpect(status().isOk());
		doReturn(new AiResponse("{\"intent\":\"ADVICE\",\"reply\":\"Ok.\"}", 5)).when(aiClient)
				.generateJson(anyString(), any());
		callAuthenticated(HttpMethod.POST, CHAT, BODY).andExpect(status().isOk());
		callAuthenticated(HttpMethod.POST, CHAT, BODY).andExpect(status().isTooManyRequests());
	}
}
