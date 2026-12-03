package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.AiNotConfiguredException;
import group16.webapp.modules.ai.client.AiResponse;
import group16.webapp.modules.ai.entity.AiRequestLog;
import group16.webapp.modules.ai.repository.AiRequestLogRepository;
import group16.webapp.modules.ai.service.AdviceSigner;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import tools.jackson.databind.json.JsonMapper;

/**
 * POST /v1/ai/assistant/chat through HTTP (real JWT, H2, mocked provider): JSON round trip of signed ADVICE answers
 * (including the longest one), tampering, shapes and sizes, 401, 503 and the audit row.
 */
class AssistantControllerTests extends AuthenticatedMvcTest {

	private static final String CHAT = "/v1/ai/assistant/chat";
	private static final JsonMapper JSON = JsonMapper.builder().build();

	@MockitoBean
	AiClient aiClient;

	@Autowired
	AiRequestLogRepository logRepository;

	@Autowired
	UserRepository userRepository;

	@Autowired
	AdviceSigner signer;

	private long callerId;

	@BeforeEach
	void setUp() {
		logRepository.deleteAll();
		callerId = userRepository.findByEmail("caller@example.com").orElseThrow().getId();
	}

	private static Map<String, Object> user(String text) {
		return Map.of("role", "USER", "text", text);
	}

	private static Map<String, Object> advice(String text, String issuedAt, String signature) {
		Map<String, Object> message = new LinkedHashMap<>();
		message.put("role", "ASSISTANT");
		message.put("kind", "ADVICE");
		message.put("text", text);
		message.put("issuedAt", issuedAt);
		message.put("signature", signature);
		return message;
	}

	private static String body(List<Map<String, Object>> messages) {
		return JSON.writeValueAsString(Map.of("messages", messages));
	}

	private void provider(String json) {
		doReturn(new AiResponse(json, 9)).when(aiClient).generateJson(anyString(), any());
	}

	private static String adviceJson(String reply) {
		return "{\"intent\":\"ADVICE\",\"reply\":" + JSON.writeValueAsString(reply) + "}";
	}

	// ---------- long answer round trip ----------

	@Test
	void theLongestAdviceAnswerCanBeSentBackInTheNextTurn() throws Exception {
		// 1500 code points: emoji (2 UTF-16 chars each) and Vietnamese letters.
		String longest = "😀".repeat(500) + "Ôn tập kỹ lưỡng ".repeat(62) + "ạ".repeat(8);
		assertThat(longest.codePointCount(0, longest.length())).isEqualTo(1500);
		provider(adviceJson(longest));

		String first = callAuthenticated(HttpMethod.POST, CHAT, body(List.of(user("Giúp mình ôn thi"))))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.kind").value("ADVICE"))
				.andReturn().getResponse().getContentAsString();
		String reply = JsonPath.read(first, "$.data.reply");
		String issuedAt = JsonPath.read(first, "$.data.issuedAt");
		String signature = JsonPath.read(first, "$.data.signature");
		assertThat(reply).isEqualTo(longest);

		provider(adviceJson("Bước tiếp theo là luyện đề."));
		ArgumentCaptor<String> prompts = ArgumentCaptor.forClass(String.class);
		callAuthenticated(HttpMethod.POST, CHAT, body(List.of(user("Giúp mình ôn thi"),
				advice(reply, issuedAt, signature), user("Rồi sao nữa?"))))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.reply").value("Bước tiếp theo là luyện đề."));

		verify(aiClient, times(2)).generateJson(prompts.capture(), any());
		assertThat(prompts.getAllValues().get(1)).contains(JSON.writeValueAsString(longest));
		assertThat(logRepository.findAll()).hasSize(2)
				.allSatisfy(row -> assertThat(row.getRequestType()).isEqualTo(AiRequestLog.ASSISTANT_CHAT));
	}

	// ---------- tampering: 400, no provider call, no audit row ----------

	@Test
	void changedRelabelledForeignOrExpiredAdviceIsRejectedBeforeTheProvider() throws Exception {
		Instant issued = Instant.now().minusSeconds(30);
		Instant issuedMs = AdviceSigner.issueTime(issued);
		String text = "1. Lập dàn ý\n2. Làm slide";
		String good = signer.sign(callerId, issuedMs, text);
		String iso = issuedMs.toString();

		Map<String, Object> dataWithText = new LinkedHashMap<>();
		dataWithText.put("role", "ASSISTANT");
		dataWithText.put("kind", "DATA");
		dataWithText.put("text", text);
		dataWithText.put("data", Map.of("topic", "TODAY"));
		Map<String, Object> dataRelabelled = new LinkedHashMap<>(advice(text, null, null));
		dataRelabelled.remove("issuedAt");
		dataRelabelled.remove("signature");
		Map<String, Object> userWithSignature = new LinkedHashMap<>(advice(text, iso, good));
		userWithSignature.put("role", "USER");
		userWithSignature.remove("kind");
		Instant old = AdviceSigner.issueTime(Instant.now().minus(Duration.ofHours(25)));
		Instant future = AdviceSigner.issueTime(Instant.now().plus(Duration.ofMinutes(5)));

		List<Map<String, Object>> tampered = new ArrayList<>(List.of(
				advice(text + ".", iso, good),
				advice(text.replace("slide", "Slide"), iso, good),
				advice(text, issuedMs.plusMillis(1).toString(), good),
				advice(text, iso, signer.sign(callerId + 1, issuedMs, text)),
				advice(text, old.toString(), signer.sign(callerId, old, text)),
				advice(text, future.toString(), signer.sign(callerId, future, text)),
				advice(text, iso, ""),
				advice(text, iso, "v1.not*base64"),
				dataWithText,
				dataRelabelled,
				userWithSignature));
		for (Map<String, Object> message : tampered) {
			callAuthenticated(HttpMethod.POST, CHAT, body(List.of(user("Giúp mình"), message, user("Tiếp đi"))))
					.andExpect(status().isBadRequest())
					.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
					.andExpect(jsonPath("$.data.messages").exists());
		}

		verify(aiClient, never()).generateJson(anyString(), any());
		assertThat(logRepository.count()).isZero();

		// The untouched answer is accepted.
		provider(adviceJson("Ok."));
		callAuthenticated(HttpMethod.POST, CHAT, body(List.of(user("Giúp mình"), advice(text, iso, good),
				user("Tiếp đi")))).andExpect(status().isOk());
	}

	// ---------- shapes and sizes ----------

	@Test
	void invalidShapesAndSizesAre400WithoutCallingTheProvider() throws Exception {
		List<String> bodies = new ArrayList<>();
		bodies.add("{}");
		bodies.add("{\"messages\":[]}");
		bodies.add(body(List.of(Map.of("role", "BOT", "text", "x"))));
		bodies.add(body(List.of(user("   "))));
		bodies.add(body(List.of(user("a".repeat(1001)))));
		bodies.add(body(List.of(Map.of("role", "USER", "kind", "ADVICE", "text", "x"))));
		bodies.add(body(List.of(user("x"), Map.of("role", "ASSISTANT", "text", "x"), user("y"))));
		bodies.add(body(List.of(user("x"), Map.of("role", "ASSISTANT", "kind", "DATA", "data", Map.of("topic",
				"ADVICE")), user("y"))));
		bodies.add(body(List.of(user("x"), advice("a".repeat(1501), Instant.now().toString(), "v1.x"), user("y"))));
		bodies.add(body(List.of(user("x"), Map.of("role", "ASSISTANT", "kind", "DATA", "data", Map.of("topic",
				"TODAY")))));
		List<Map<String, Object>> twentyOne = new ArrayList<>();
		for (int i = 0; i < 21; i++) {
			twentyOne.add(user("câu " + i));
		}
		bodies.add(body(twentyOne));
		List<Map<String, Object>> tooLong = new ArrayList<>();
		for (int i = 0; i < 12; i++) {
			tooLong.add(user("a".repeat(1000)));
		}
		tooLong.add(user("b"));
		bodies.add(body(tooLong));
		bodies.add("{\"messages\":[{\"role\":\"USER\",\"text\":\"x\"}],\"context\":{\"durationMinutes\":0}}");
		bodies.add("{\"messages\":[{\"role\":\"USER\",\"text\":\"x\"}],\"context\":{\"taskIds\":[-1]}}");

		for (String json : bodies) {
			callAuthenticated(HttpMethod.POST, CHAT, json)
					.andExpect(status().isBadRequest())
					.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		}
		verify(aiClient, never()).generateJson(anyString(), any());
		assertThat(logRepository.count()).isZero();
	}

	@Test
	void exactly12000CodePointsAnd20MessagesAreAccepted() throws Exception {
		provider(adviceJson("Ok."));
		List<Map<String, Object>> messages = new ArrayList<>();
		for (int i = 0; i < 12; i++) {
			messages.add(user("a".repeat(1000)));
		}
		for (int i = 0; i < 8; i++) {
			messages.add(Map.of("role", "ASSISTANT", "kind", "DATA", "data", Map.of("topic", "TODAY")));
		}
		messages.add(user("a".repeat(1000)));
		messages.removeFirst();
		assertThat(messages).hasSize(20);
		callAuthenticated(HttpMethod.POST, CHAT, body(messages)).andExpect(status().isOk());
	}

	@Test
	void anonymousIs401() throws Exception {
		callAnonymous(HttpMethod.POST, CHAT, body(List.of(user("Hôm nay mình có gì?"))))
				.andExpect(status().isUnauthorized());
		verify(aiClient, never()).generateJson(anyString(), any());
	}

	// ---------- provider failures: 503 + one audit row ----------

	@Test
	void notConfiguredTimeoutAndInvalidAnswersAre503WithAnAuditRow() throws Exception {
		String request = body(List.of(user("Giúp mình học tốt hơn")));

		doThrow(new AiNotConfiguredException()).when(aiClient).generateJson(anyString(), any());
		callAuthenticated(HttpMethod.POST, CHAT, request).andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("AI_UNAVAILABLE"));

		doThrow(new AppException(ErrorCode.AI_UNAVAILABLE)).when(aiClient).generateJson(anyString(), any());
		callAuthenticated(HttpMethod.POST, CHAT, request).andExpect(status().isServiceUnavailable());

		provider(adviceJson("x".repeat(1501)));
		callAuthenticated(HttpMethod.POST, CHAT, request).andExpect(status().isServiceUnavailable());

		provider("{\"intent\":\"DELETE_EVERYTHING\"}");
		callAuthenticated(HttpMethod.POST, CHAT, request).andExpect(status().isServiceUnavailable());

		List<AiRequestLog> rows = logRepository.findAll();
		assertThat(rows).hasSize(4).allSatisfy(row -> {
			assertThat(row.getRequestType()).isEqualTo(AiRequestLog.ASSISTANT_CHAT);
			assertThat(row.isSuccess()).isFalse();
		});
		assertThat(rows).extracting(AiRequestLog::getErrorCode)
				.containsExactly("AI_NOT_CONFIGURED", "AI_UNAVAILABLE", "AI_UNAVAILABLE", "AI_UNAVAILABLE");
		assertThat(rows).extracting(AiRequestLog::getTokensUsed).containsExactly(0, null, 9, 9);
	}

	@Test
	void parseEndpointIsUnchangedAndStillAuditsTaskParse() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse("{\"title\":\"Viết báo cáo\"}", 3));
		callAuthenticated(HttpMethod.POST, "/v1/ai/tasks/parse", "{\"text\":\"Viết báo cáo\"}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.title").value("Viết báo cáo"));
		assertThat(logRepository.findAll()).singleElement()
				.satisfies(row -> assertThat(row.getRequestType()).isEqualTo(AiRequestLog.TASK_PARSE));
	}
}
