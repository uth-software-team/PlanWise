package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.AiNotConfiguredException;
import group16.webapp.modules.ai.client.AiResponse;
import group16.webapp.modules.ai.client.TaskDraftJsonSchema;
import group16.webapp.modules.ai.dto.TaskDraftResponse;
import group16.webapp.modules.ai.service.AiRequestLogWriter;
import group16.webapp.modules.ai.service.AiTaskParseService;
import group16.webapp.modules.ai.service.TaskDraftValidator;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataIntegrityViolationException;

/**
 * AI-02 service rules with an isolated test client (Mockito), the real validator and a mocked audit writer:
 * account check before any AI call, time zone fallback, one audit attempt per AI call with the agreed
 * error code / token values, and audit failures that never change the result.
 */
class AiTaskParseServiceTests {

	private static final Long USER_ID = 7L;
	private static final String TEXT = "Ôn thi Cơ sở dữ liệu 3 tiếng trước thứ Sáu tuần sau, ưu tiên cao";
	private static final Instant NOW = Instant.parse("2026-11-26T16:59:00Z");
	private static final String VALID = "{\"title\":\"Ôn thi Cơ sở dữ liệu\",\"deadline\":\"2026-12-04T00:00:00+07:00\","
			+ "\"priority\":\"HIGH\",\"estimatedDurationMinutes\":180,\"estimatedDurationGuessed\":false}";

	private final AiClient aiClient = mock(AiClient.class);
	private final AiRequestLogWriter logWriter = mock(AiRequestLogWriter.class);
	private final UserApi userApi = mock(UserApi.class);
	private final AiTaskParseService service = new AiTaskParseService(aiClient, new TaskDraftValidator(), logWriter,
			userApi, Clock.fixed(NOW, ZoneOffset.UTC));

	@BeforeEach
	void activeUserInHoChiMinh() {
		givenUser(new UserSummary(USER_ID, "a@example.com", "A", "Asia/Ho_Chi_Minh", true));
	}

	private void givenUser(UserSummary user) {
		when(userApi.findById(USER_ID)).thenReturn(Optional.ofNullable(user));
	}

	private static String sha256(String text) throws Exception {
		return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
	}

	private String sentPrompt() {
		ArgumentCaptor<String> prompt = ArgumentCaptor.forClass(String.class);
		verify(aiClient).generateJson(prompt.capture(), eq(TaskDraftJsonSchema.SCHEMA));
		return prompt.getValue();
	}

	// ---- account ----

	@Test
	void missingAccountIs401WithoutAiCallOrAudit() {
		givenUser(null);

		assertThatThrownBy(() -> service.parse(USER_ID, TEXT)).isInstanceOfSatisfying(AppException.class,
				ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.UNAUTHENTICATED));
		verifyNoInteractions(aiClient, logWriter);
	}

	@Test
	void inactiveAccountIs401WithoutAiCallOrAudit() {
		givenUser(new UserSummary(USER_ID, "a@example.com", "A", "Asia/Ho_Chi_Minh", false));

		assertThatThrownBy(() -> service.parse(USER_ID, TEXT)).isInstanceOfSatisfying(AppException.class,
				ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.UNAUTHENTICATED));
		verifyNoInteractions(aiClient, logWriter);
	}

	// ---- prompt ----

	@Test
	void promptUsesTheAccountZoneAndTheFixedClockAndNoAccountData() {
		givenUser(new UserSummary(987654321L, "private.person@example.com", "Private Person", "Asia/Ho_Chi_Minh",
				true));
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse("{}", 5));

		service.parse(USER_ID, TEXT);

		assertThat(sentPrompt()).contains("2026-11-26T23:59:00+07:00").contains("Asia/Ho_Chi_Minh")
				.contains("2026-12-04T00:00:00+07:00").contains(TEXT)
				.doesNotContain("private.person@example.com").doesNotContain("Private Person")
				.doesNotContain("987654321");
	}

	@ParameterizedTest
	@NullSource
	@ValueSource(strings = {"", "Mars/Olympus", "UTC+7", "not a zone"})
	void missingOrInvalidZoneFallsBackToTheDefault(String timezone) {
		givenUser(new UserSummary(USER_ID, "a@example.com", "A", timezone, true));
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse("{}", 5));

		service.parse(USER_ID, TEXT);

		assertThat(sentPrompt()).contains("in time zone Asia/Ho_Chi_Minh").contains("2026-11-26T23:59:00+07:00");
	}

	// ---- outcomes and audit ----

	@Test
	void validDraftIsReturnedAndAuditedAsSuccessWithUsage() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse(VALID, 42));

		TaskDraftResponse draft = service.parse(USER_ID, TEXT);

		assertThat(draft).isEqualTo(new TaskDraftResponse("Ôn thi Cơ sở dữ liệu",
				Instant.parse("2026-12-03T17:00:00Z"), "HIGH", null, 180, false));
		verify(logWriter).record(eq(USER_ID), eq(sha256(TEXT)), eq(42), anyInt(), isNull());
	}

	@Test
	void unknownUsageIsAuditedAsNull() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse("{}", null));

		service.parse(USER_ID, TEXT);

		verify(logWriter).record(eq(USER_ID), eq(sha256(TEXT)), isNull(), anyInt(), isNull());
	}

	@Test
	void invalidDraftIs503AndKeepsTheUsageReceivedBeforeValidation() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse("{\"title\":null}", 42));

		assertThatThrownBy(() -> service.parse(USER_ID, TEXT)).isInstanceOfSatisfying(AppException.class,
				ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.AI_UNAVAILABLE));
		verify(logWriter).record(eq(USER_ID), eq(sha256(TEXT)), eq(42), anyInt(), eq("AI_UNAVAILABLE"));
	}

	@Test
	void providerFailureIs503WithUnknownUsage() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenThrow(new AppException(ErrorCode.AI_UNAVAILABLE));

		assertThatThrownBy(() -> service.parse(USER_ID, TEXT)).isInstanceOfSatisfying(AppException.class,
				ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.AI_UNAVAILABLE));
		verify(logWriter).record(eq(USER_ID), eq(sha256(TEXT)), isNull(), anyInt(), eq("AI_UNAVAILABLE"));
	}

	@Test
	void notConfiguredIs503AuditedAsNotConfiguredWithZeroTokens() throws Exception {
		when(aiClient.generateJson(anyString(), any())).thenThrow(new AiNotConfiguredException());

		assertThatThrownBy(() -> service.parse(USER_ID, TEXT)).isInstanceOf(AiNotConfiguredException.class)
				.isInstanceOfSatisfying(AppException.class,
						ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.AI_UNAVAILABLE));
		verify(logWriter).record(eq(USER_ID), eq(sha256(TEXT)), eq(0), anyInt(), eq("AI_NOT_CONFIGURED"));
	}

	@Test
	void unexpectedErrorInTheClientPropagatesAndIsAuditedAsInternalError() throws Exception {
		IllegalStateException bug = new IllegalStateException("bug");
		when(aiClient.generateJson(anyString(), any())).thenThrow(bug);

		assertThatThrownBy(() -> service.parse(USER_ID, TEXT)).isSameAs(bug);
		verify(logWriter).record(eq(USER_ID), eq(sha256(TEXT)), isNull(), anyInt(), eq("INTERNAL_ERROR"));
	}

	@Test
	void unexpectedErrorAfterTheResponseKeepsTheUsage() throws Exception {
		TaskDraftValidator brokenValidator = mock(TaskDraftValidator.class);
		IllegalStateException bug = new IllegalStateException("bug");
		when(brokenValidator.validate(anyString())).thenThrow(bug);
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse(VALID, 42));
		AiTaskParseService withBrokenValidator = new AiTaskParseService(aiClient, brokenValidator, logWriter, userApi,
				Clock.fixed(NOW, ZoneOffset.UTC));

		assertThatThrownBy(() -> withBrokenValidator.parse(USER_ID, TEXT)).isSameAs(bug);
		verify(logWriter).record(eq(USER_ID), eq(sha256(TEXT)), eq(42), anyInt(), eq("INTERNAL_ERROR"));
	}

	// ---- audit failures never change the result ----

	@Test
	void auditFailureKeepsTheSuccessfulDraft() {
		when(aiClient.generateJson(anyString(), any())).thenReturn(new AiResponse(VALID, 42));
		doThrow(new DataIntegrityViolationException("commit failed")).when(logWriter)
				.record(any(), anyString(), any(), anyInt(), any());

		assertThat(service.parse(USER_ID, TEXT).estimatedDurationMinutes()).isEqualTo(180);
	}

	@Test
	void auditFailureKeepsTheOriginal503() {
		AppException original = new AppException(ErrorCode.AI_UNAVAILABLE);
		when(aiClient.generateJson(anyString(), any())).thenThrow(original);
		doThrow(new IllegalStateException("db down")).when(logWriter)
				.record(any(), anyString(), any(), anyInt(), any());

		assertThatThrownBy(() -> service.parse(USER_ID, TEXT)).isSameAs(original);
	}

	@Test
	void auditFailureKeepsTheOriginalInternalError() {
		IllegalStateException bug = new IllegalStateException("bug");
		when(aiClient.generateJson(anyString(), any())).thenThrow(bug);
		doThrow(new IllegalStateException("db down")).when(logWriter)
				.record(any(), anyString(), any(), anyInt(), any());

		assertThatThrownBy(() -> service.parse(USER_ID, TEXT)).isSameAs(bug);
	}
}
