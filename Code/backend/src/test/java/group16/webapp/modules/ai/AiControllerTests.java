package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.AiResponse;
import group16.webapp.modules.ai.entity.AiRequestLog;
import group16.webapp.modules.ai.repository.AiRequestLogRepository;
import group16.webapp.modules.ai.service.AiRequestLogWriter;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpMethod;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

/**
 * AI-02 through HTTP with an isolated test client (mocked {@link AiClient}); validator, service, audit writer and
 * the H2 database are real. Checks the JSON actually sent to the client, that parse never creates a task while
 * saving through POST /v1/tasks does, the 503 / 500 paths and that audit failures never change the response.
 */
class AiControllerTests extends AuthenticatedMvcTest {

	private static final String PARSE = "/v1/ai/tasks/parse";
	private static final String TEXT = "Ôn thi Cơ sở dữ liệu 3 tiếng trước thứ Sáu tuần sau, ưu tiên cao";
	private static final String BODY = "{\"text\":\"" + TEXT + "\"}";
	private static final String FULL_DRAFT = "{\"title\":\"  Ôn thi Cơ sở dữ liệu \",\"deadline\":\"2026-12-04T00:00:00+07:00\","
			+ "\"priority\":\"HIGH\",\"category\":\"STUDY\",\"estimatedDurationMinutes\":180,"
			+ "\"estimatedDurationGuessed\":false}";

	@MockitoBean
	AiClient aiClient;

	@MockitoSpyBean
	AiRequestLogWriter logWriter;

	@Autowired
	AiRequestLogRepository logRepository;

	@Autowired
	TaskRepository taskRepository;

	@BeforeEach
	void cleanUp() {
		logRepository.deleteAll();
		taskRepository.deleteAll();
	}

	private AiRequestLog onlyAuditRow() {
		assertThat(logRepository.findAll()).hasSize(1);
		return logRepository.findAll().getFirst();
	}

	@Test
	void validDraftIsReturnedExactlyAsJsonWithAbsentFieldsLeftOut() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse(
				"{\"title\":\"Viết báo cáo\",\"estimatedDurationMinutes\":90,\"estimatedDurationGuessed\":true}", 42));

		String body = callAuthenticated(HttpMethod.POST, PARSE, "{\"text\":\"Viết báo cáo\"}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.success").value(true))
				.andReturn().getResponse().getContentAsString();

		Map<String, Object> data = JsonPath.read(body, "$.data");
		assertThat(data).containsOnlyKeys("title", "estimatedDurationMinutes", "estimatedDurationGuessed")
				.containsEntry("title", "Viết báo cáo")
				.containsEntry("estimatedDurationMinutes", 90)
				.containsEntry("estimatedDurationGuessed", true);
		assertThat(onlyAuditRow()).satisfies(row -> {
			assertThat(row.isSuccess()).isTrue();
			assertThat(row.getErrorCode()).isNull();
			assertThat(row.getTokensUsed()).isEqualTo(42);
		});
	}

	@Test
	void emptyDraftIsAnEmptyDataObject() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse("{}", 3));

		String body = callAuthenticated(HttpMethod.POST, PARSE, BODY)
				.andExpect(status().isOk())
				.andReturn().getResponse().getContentAsString();

		Map<String, Object> data = JsonPath.read(body, "$.data");
		assertThat(data).isEmpty();
	}

	@Test
	void parseCreatesNoTaskAndSavingTheEditedDraftCreatesExactlyOne() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse(FULL_DRAFT, 42));

		String parsed = callAuthenticated(HttpMethod.POST, PARSE, BODY)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.title").value("Ôn thi Cơ sở dữ liệu"))
				.andExpect(jsonPath("$.data.deadline").value("2026-12-03T17:00:00Z"))
				.andExpect(jsonPath("$.data.estimatedDurationMinutes").value(180))
				.andReturn().getResponse().getContentAsString();

		assertThat(taskRepository.count()).isZero();
		callAuthenticated(HttpMethod.GET, "/v1/tasks", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.totalElements").value(0));

		// The user edits the draft (180 -> 150 minutes) and saves it through the normal task API.
		String title = JsonPath.read(parsed, "$.data.title");
		String deadline = JsonPath.read(parsed, "$.data.deadline");
		String save = """
				{"title":"%s","deadline":"%s","priority":"HIGH","category":"STUDY","estimatedDurationMinutes":150}
				""".formatted(title, deadline);
		String created = callAuthenticated(HttpMethod.POST, "/v1/tasks", save)
				.andExpect(status().isCreated())
				.andReturn().getResponse().getContentAsString();
		long taskId = ((Number) JsonPath.read(created, "$.data.id")).longValue();

		assertThat(taskRepository.count()).isEqualTo(1);
		callAuthenticated(HttpMethod.GET, "/v1/tasks/" + taskId, null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(taskId))
				.andExpect(jsonPath("$.data.title").value("Ôn thi Cơ sở dữ liệu"))
				.andExpect(jsonPath("$.data.estimatedDurationMinutes").value(150))
				.andExpect(jsonPath("$.data.priority").value("HIGH"));
	}

	@Test
	void invalidDraftIs503AndTheAuditKeepsTheUsage() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse("{\"estimatedDurationMinutes\":\"180\"}", 42));

		callAuthenticated(HttpMethod.POST, PARSE, BODY)
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("AI_UNAVAILABLE"));

		assertThat(onlyAuditRow()).satisfies(row -> {
			assertThat(row.isSuccess()).isFalse();
			assertThat(row.getErrorCode()).isEqualTo("AI_UNAVAILABLE");
			assertThat(row.getTokensUsed()).isEqualTo(42);
		});
		assertThat(taskRepository.count()).isZero();
	}

	@Test
	void providerFailureIs503WithUnknownUsage() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenThrow(new AppException(ErrorCode.AI_UNAVAILABLE));

		callAuthenticated(HttpMethod.POST, PARSE, BODY)
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("AI_UNAVAILABLE"));

		assertThat(onlyAuditRow()).satisfies(row -> {
			assertThat(row.getErrorCode()).isEqualTo("AI_UNAVAILABLE");
			assertThat(row.getTokensUsed()).isNull();
		});
	}

	@Test
	void unexpectedInternalErrorIs500AndAuditedAsInternalError() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenThrow(new IllegalStateException("bug"));

		callAuthenticated(HttpMethod.POST, PARSE, BODY)
				.andExpect(status().isInternalServerError())
				.andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));

		assertThat(onlyAuditRow()).satisfies(row -> {
			assertThat(row.isSuccess()).isFalse();
			assertThat(row.getErrorCode()).isEqualTo("INTERNAL_ERROR");
			assertThat(row.getTokensUsed()).isNull();
		});
	}

	@Test
	void auditFailureKeepsThe200Response() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse(FULL_DRAFT, 42));
		doThrow(new DataIntegrityViolationException("commit failed")).when(logWriter)
				.record(any(), anyString(), any(), anyInt(), any());

		callAuthenticated(HttpMethod.POST, PARSE, BODY)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.success").value(true))
				.andExpect(jsonPath("$.data.estimatedDurationMinutes").value(180));

		assertThat(logRepository.count()).isZero();
	}

	@Test
	void auditFailureKeepsThe503Response() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenThrow(new AppException(ErrorCode.AI_UNAVAILABLE));
		doThrow(new DataIntegrityViolationException("commit failed")).when(logWriter)
				.record(any(), anyString(), any(), anyInt(), any());

		callAuthenticated(HttpMethod.POST, PARSE, BODY)
				.andExpect(status().isServiceUnavailable())
				.andExpect(jsonPath("$.code").value("AI_UNAVAILABLE"));

		assertThat(logRepository.count()).isZero();
	}
}
