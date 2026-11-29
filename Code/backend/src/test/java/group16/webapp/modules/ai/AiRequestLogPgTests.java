package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.AiResponse;
import group16.webapp.modules.ai.client.UnconfiguredAiClient;
import group16.webapp.modules.ai.dto.TaskDraftResponse;
import group16.webapp.modules.ai.service.AiRequestLogWriter;
import group16.webapp.modules.ai.service.AiTaskParseService;
import group16.webapp.modules.ai.service.TaskDraftValidator;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.dto.TaskCreateRequest;
import group16.webapp.modules.task.service.TaskService;
import group16.webapp.support.PostgresContainerTest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * AI-02 on PostgreSQL (V9 constraints, real FK to users). Audit rows are read back from a separate transaction
 * after the parse returned or failed. The success path uses an isolated test client (a lambda) with the real
 * validator, audit writer, UserApi and database; parse creates no task, saving through TaskService creates one.
 * Cleanup follows the FKs: ai_request_logs, then tasks, then users.
 */
class AiRequestLogPgTests extends PostgresContainerTest {

	private static final String TEXT = "Ôn thi Cơ sở dữ liệu 3 tiếng trước thứ Sáu tuần sau, ưu tiên cao";
	private static final String DRAFT = "{\"title\":\"Ôn thi Cơ sở dữ liệu\",\"deadline\":\"2026-12-04T00:00:00+07:00\","
			+ "\"priority\":\"HIGH\",\"category\":\"STUDY\",\"estimatedDurationMinutes\":180,"
			+ "\"estimatedDurationGuessed\":false}";

	@Autowired
	private AiTaskParseService parseService;

	@Autowired
	private AiClient aiClient;

	@Autowired
	private TaskDraftValidator validator;

	@Autowired
	private AiRequestLogWriter logWriter;

	@Autowired
	private UserApi userApi;

	@Autowired
	private TaskService taskService;

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private JdbcTemplate jdbc;

	@Autowired
	private PlatformTransactionManager transactionManager;

	private final List<Long> userIds = new ArrayList<>();
	private Long userId;

	@BeforeEach
	void createUser() {
		userId = userRepository.save(new User("ai-pg-" + System.nanoTime() + "@example.com", "$2a$10$hash", "AI PG",
				"Asia/Ho_Chi_Minh")).getId();
		userIds.add(userId);
	}

	@AfterEach
	void cleanUp() {
		for (Long id : userIds) {
			jdbc.update("DELETE FROM ai_request_logs WHERE user_id = ?", id);
			jdbc.update("DELETE FROM tasks WHERE owner_user_id = ?", id);
			jdbc.update("DELETE FROM users WHERE id = ?", id);
		}
		userIds.clear();
	}

	/** Reads in a new transaction, independent of the one the writer committed. */
	private List<Map<String, Object>> auditRowsFromAnotherTransaction() {
		TransactionTemplate tx = new TransactionTemplate(transactionManager);
		tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
		tx.setReadOnly(true);
		return tx.execute(status -> jdbc.queryForList(
				"SELECT user_id, request_type, prompt_hash, tokens_used, latency_ms, success, error_code, created_at "
						+ "FROM ai_request_logs WHERE user_id = ? ORDER BY id", userId));
	}

	private int taskCount() {
		return jdbc.queryForObject("SELECT count(*) FROM tasks WHERE owner_user_id = ?", Integer.class, userId);
	}

	private AiTaskParseService serviceWith(AiClient client) {
		return new AiTaskParseService(client, validator, logWriter, userApi);
	}

	private static String sha256(String text) throws Exception {
		return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
	}

	@Test
	void notConfiguredParseIs503AndItsAuditRowIsCommitted() throws Exception {
		assertThat(aiClient).isInstanceOf(UnconfiguredAiClient.class);

		assertThatThrownBy(() -> parseService.parse(userId, TEXT)).isInstanceOfSatisfying(AppException.class,
				ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.AI_UNAVAILABLE));

		assertThat(auditRowsFromAnotherTransaction()).singleElement().satisfies(row -> {
			assertThat(row).containsEntry("user_id", userId)
					.containsEntry("request_type", "TASK_PARSE")
					.containsEntry("prompt_hash", sha256(TEXT))
					.containsEntry("tokens_used", 0)
					.containsEntry("success", false)
					.containsEntry("error_code", "AI_NOT_CONFIGURED");
			assertThat((Integer) row.get("latency_ms")).isGreaterThanOrEqualTo(0);
			assertThat(row.get("created_at")).isNotNull();
		});
		assertThat(taskCount()).isZero();
	}

	@Test
	void successfulParseCreatesNoTaskAndSavingTheEditedDraftCreatesOne() {
		AiClient isolatedTestClient = (prompt, schema) -> new AiResponse(DRAFT, 42);

		TaskDraftResponse draft = serviceWith(isolatedTestClient).parse(userId, TEXT);

		assertThat(draft.estimatedDurationMinutes()).isEqualTo(180);
		assertThat(taskCount()).isZero();
		assertThat(auditRowsFromAnotherTransaction()).singleElement().satisfies(row -> assertThat(row)
				.containsEntry("success", true).containsEntry("tokens_used", 42).containsEntry("error_code", null));

		// The user changes 180 to 150 minutes and saves (the service behind POST /v1/tasks).
		Long taskId = taskService.createTask(userId, new TaskCreateRequest(draft.title(), null, draft.deadline(),
				TaskPriority.valueOf(draft.priority()), TaskCategory.valueOf(draft.category()), 150)).id();

		assertThat(taskCount()).isEqualTo(1);
		Map<String, Object> saved = jdbc.queryForMap(
				"SELECT owner_user_id, title, estimated_duration_minutes, priority, deadline FROM tasks WHERE id = ?",
				taskId);
		assertThat(saved).containsEntry("owner_user_id", userId)
				.containsEntry("title", "Ôn thi Cơ sở dữ liệu")
				.containsEntry("estimated_duration_minutes", 150)
				.containsEntry("priority", "HIGH");
	}

	@Test
	void invalidOutputKeepsTheUsageOnTheFailedRow() {
		AiClient isolatedTestClient = (prompt, schema) -> new AiResponse("{\"title\":null}", 42);

		assertThatThrownBy(() -> serviceWith(isolatedTestClient).parse(userId, TEXT))
				.isInstanceOfSatisfying(AppException.class,
						ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.AI_UNAVAILABLE));

		assertThat(auditRowsFromAnotherTransaction()).singleElement().satisfies(row -> assertThat(row)
				.containsEntry("success", false).containsEntry("tokens_used", 42)
				.containsEntry("error_code", "AI_UNAVAILABLE"));
	}

	@Test
	void unknownUsageIsStoredAsNull() {
		logWriter.record(userId, "a".repeat(64), null, 12, "AI_UNAVAILABLE");
		logWriter.record(userId, "b".repeat(64), null, 0, null);

		assertThat(auditRowsFromAnotherTransaction()).extracting(row -> row.get("tokens_used"))
				.containsExactly(null, null);
	}

	@Test
	void theWriterSurfacesDatabaseErrorsSoTheServiceCanContainThem() {
		assertThatThrownBy(() -> logWriter.record(Long.MAX_VALUE, "c".repeat(64), 0, 1, null))
				.isInstanceOf(DataIntegrityViolationException.class);
	}

	@Test
	void anAuditCommitFailureDuringParseKeepsTheOriginal503() {
		// The account exists for the account check; the isolated test client then deletes it and fails, so the
		// audit insert breaks the FK inside the writer's own transaction. The caller still gets the 503.
		AiClient deletesTheAccountThenFails = (prompt, schema) -> {
			jdbc.update("DELETE FROM users WHERE id = ?", userId);
			throw new AppException(ErrorCode.AI_UNAVAILABLE);
		};

		assertThatThrownBy(() -> serviceWith(deletesTheAccountThenFails).parse(userId, TEXT))
				.isInstanceOfSatisfying(AppException.class,
						ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.AI_UNAVAILABLE));
		assertThat(auditRowsFromAnotherTransaction()).isEmpty();
	}
}
