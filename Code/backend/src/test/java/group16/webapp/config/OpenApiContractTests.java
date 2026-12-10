package group16.webapp.config;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import tools.jackson.databind.json.JsonMapper;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * F-05 contract freeze guard: the generated OpenAPI document must expose exactly the MVP endpoints and
 * describe auth, statuses, server base and internal references the way the runtime behaves. Changing the
 * endpoint set needs a TV1-approved contract change (docs/plan/01_CONTRACT_GATES.md) and a new snapshot
 * ({@code ./gradlew exportOpenApi}).
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OpenApiContractTests extends AuthenticatedMvcTest {

	/**
	 * The 85 MVP operations under /api (design doc table 4.3 minus P1 cuts and /join, plus CG-11, D16 transfer, AU-04,
	 * email verification AS-03 assignee task status and DB-01 dashboard summary, the four WP-1 in-app notification operations the two WP-2b read-only group task operations the seven WP-2a group invitation operations, which replace the direct member add, and the four WP-4 lifecycle operations: assignment destination lookup, reopen, task cancel, session complete, plus WP-5: the Leader Group Task update and the owner schedule conflict read, plus WP-6: the group dashboard, the group assignment history and the caller's assignment history, plus the read-only group common-time lookup and the six shared group event operations, plus E1/E2: manual session place/move/create-with-task, personal event read and preview, nearest alternatives and the Confirm preview, plus the read-only AI assistant chat of phase 1, plus the audit TGE-04 Leader task reopen).
	 */
	static final Set<String> EXPECTED_OPERATIONS = Set.of(
			"POST /v1/auth/register", "POST /v1/auth/login", "POST /v1/auth/logout",
			"POST /v1/auth/password/forgot", "POST /v1/auth/password/reset",
			"POST /v1/auth/email/verify", "POST /v1/auth/email/verification/resend",
			"GET /v1/users/me", "PUT /v1/users/me",
			"GET /v1/tasks", "POST /v1/tasks", "GET /v1/tasks/{id}", "PUT /v1/tasks/{id}",
			"DELETE /v1/tasks/{id}", "PATCH /v1/tasks/{id}/status", "PATCH /v1/tasks/{id}/parent",
			"GET /v1/availability-rules", "POST /v1/availability-rules",
			"PUT /v1/availability-rules/{id}", "DELETE /v1/availability-rules/{id}",
			"GET /v1/fixed-events", "POST /v1/fixed-events",
			"PUT /v1/fixed-events/{id}", "DELETE /v1/fixed-events/{id}",
			"GET /v1/fixed-events/{id}", "POST /v1/fixed-events/preview",
			"GET /v1/calendar",
			"GET /v1/groups", "POST /v1/groups", "GET /v1/groups/{id}", "PUT /v1/groups/{id}",
			"PATCH /v1/groups/{id}/members/{userId}",
			"DELETE /v1/groups/{id}/members/{userId}", "POST /v1/groups/{id}/transfer-leadership",
			"GET /v1/groups/{id}/availability", "POST /v1/groups/{id}/availability/common-times",
			"POST /v1/groups/{groupId}/events", "GET /v1/groups/{groupId}/events", "GET /v1/group-events",
			"GET /v1/group-events/{eventId}", "POST /v1/group-events/{eventId}/respond",
			"POST /v1/group-events/{eventId}/cancel",
			"POST /v1/groups/{groupId}/invitations", "GET /v1/groups/{groupId}/invitations",
			"POST /v1/groups/{groupId}/invitations/{invitationId}/revoke",
			"GET /v1/group-invitations", "GET /v1/group-invitations/{invitationId}",
			"POST /v1/group-invitations/{invitationId}/accept", "POST /v1/group-invitations/{invitationId}/decline",
			"GET /v1/groups/{groupId}/tasks", "GET /v1/groups/{groupId}/tasks/{taskId}",
			"PUT /v1/groups/{groupId}/tasks/{taskId}",
			"GET /v1/assignments", "POST /v1/assignments", "POST /v1/assignments/{id}/accept",
			"POST /v1/assignments/{id}/decline", "POST /v1/assignments/{id}/revoke",
			"PATCH /v1/assignments/{id}/task-status",
			"GET /v1/assignments/{id}", "POST /v1/assignments/{id}/reopen", "POST /v1/assignments/tasks/{taskId}/cancel",
			"POST /v1/assignments/tasks/{taskId}/reopen",
			"POST /v1/schedules/sessions/{id}/complete", "GET /v1/schedules/conflicts/{id}",
			"GET /v1/groups/{groupId}/dashboard", "GET /v1/groups/{groupId}/assignment-history",
			"GET /v1/assignments/history",
			"POST /v1/schedules/generate", "GET /v1/schedules/proposals/{proposalId}",
			"DELETE /v1/schedules/proposals/{proposalId}", "PUT /v1/schedules/sessions/{id}",
			"DELETE /v1/schedules/sessions/{id}", "POST /v1/schedules/{proposalId}/confirm",
			"POST /v1/schedules/sessions", "PATCH /v1/schedules/sessions/{id}", "POST /v1/schedules/manual-tasks",
			"POST /v1/schedules/alternatives", "POST /v1/schedules/{proposalId}/confirm-preview",
			"POST /v1/ai/tasks/parse", "POST /v1/ai/assistant/chat", "GET /v1/dashboard/summary", "GET /v1/dashboard/tasks",
			"GET /v1/notifications", "GET /v1/notifications/unread-count",
			"PATCH /v1/notifications/{id}/read", "PATCH /v1/notifications/read-all");

	private static final Set<String> HTTP_METHODS =
			Set.of("get", "put", "post", "delete", "options", "head", "patch", "trace");

	private Map<String, Object> docs;

	@BeforeAll
	void loadDocs() throws Exception {
		String json = mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
						.get("/v3/api-docs"))
				.andReturn().getResponse().getContentAsString();
		docs = parse(json);
	}

	@Test
	void exposesExactlyTheMvpOperations() {
		assertThat(EXPECTED_OPERATIONS).hasSize(86);
		assertThat(operations(docs)).containsExactlyInAnyOrderElementsOf(EXPECTED_OPERATIONS);
	}

	@Test
	void registerAndLoginArePublicAndLogoutNeedsBearer() {
		assertThat(operation("/v1/auth/register", "post")).containsEntry("security", List.of());
		assertThat(operation("/v1/auth/login", "post")).containsEntry("security", List.of());
		assertThat(effectiveSecurity("/v1/auth/logout", "post")).isEqualTo(List.of(Map.of("bearerAuth", List.of())));
		assertThat(effectiveSecurity("/v1/users/me", "get")).isEqualTo(List.of(Map.of("bearerAuth", List.of())));
	}

	@Test
	void passwordRecoveryIsPublicAndDocuments202And204() {
		assertThat(operation("/v1/auth/password/forgot", "post")).containsEntry("security", List.of());
		assertThat(operation("/v1/auth/password/reset", "post")).containsEntry("security", List.of());
		assertThat(responses("/v1/auth/password/forgot", "post")).containsKey("202").doesNotContainKey("200");
		assertThat(operation("/v1/auth/email/verify", "post")).containsEntry("security", List.of());
		assertThat(operation("/v1/auth/email/verification/resend", "post")).containsEntry("security", List.of());
		assertThat(responses("/v1/auth/email/verification/resend", "post")).containsKey("202").doesNotContainKey("200");
		Map<String, Object> verify = responses("/v1/auth/email/verify", "post");
		assertThat(verify).containsKey("204").doesNotContainKey("200");
		assertThat(asMap(verify.get("204"))).doesNotContainKey("content");
		Map<String, Object> reset = responses("/v1/auth/password/reset", "post");
		assertThat(reset).containsKey("204").doesNotContainKey("200");
		assertThat(asMap(reset.get("204"))).doesNotContainKey("content");
	}

	@Test
	void registerDocuments202AndLogoutDocuments204WithoutContent() {
		Map<String, Object> register = responses("/v1/auth/register", "post");
		assertThat(register).containsKey("202").doesNotContainKey("200").doesNotContainKey("201");

		Map<String, Object> logout = responses("/v1/auth/logout", "post");
		assertThat(logout).containsKey("204").doesNotContainKey("200");
		assertThat(asMap(logout.get("204"))).doesNotContainKey("content");
	}

	@Test
	void groupTaskListHasAnOptionalStatusQueryFilterOnTheSameOperation() {
		List<Object> parameters = asList(operation("/v1/groups/{groupId}/tasks", "get").get("parameters"));
		Map<String, Object> status = parameters.stream().map(OpenApiContractTests::asMap)
				.filter(p -> "status".equals(p.get("name"))).findFirst().orElseThrow();
		assertThat(status).containsEntry("in", "query");
		assertThat(status.get("required")).isIn(null, Boolean.FALSE);
		assertThat(asList(asMap(status.get("schema")).get("enum")))
				.containsExactlyInAnyOrder("TODO", "IN_PROGRESS", "COMPLETED", "CANCELLED");
		assertThat(parameters.stream().map(p -> asMap(p).get("name")).toList())
				.contains("groupId", "page", "size");
	}

	@Test
	void myGroupEventListHasAnOptionalGroupIdQueryOnTheSameOperation() {
		List<Object> parameters = asList(operation("/v1/group-events", "get").get("parameters"));
		Map<String, Object> groupId = parameters.stream().map(OpenApiContractTests::asMap)
				.filter(p -> "groupId".equals(p.get("name"))).findFirst().orElseThrow();
		assertThat(groupId).containsEntry("in", "query");
		assertThat(groupId.get("required")).isIn(null, Boolean.FALSE);
		assertThat(asMap(groupId.get("schema"))).containsEntry("type", "integer");
		assertThat(parameters.stream().map(p -> asMap(p).get("name")).toList()).contains("page", "size");
	}

	@Test
	void assistantChatNeedsBearerAndDocumentsItsErrorStatuses() {
		assertThat(effectiveSecurity("/v1/ai/assistant/chat", "post"))
				.isEqualTo(List.of(Map.of("bearerAuth", List.of())));
		Map<String, Object> responses = responses("/v1/ai/assistant/chat", "post");
		assertThat(responses).containsKeys("200", "400", "401", "429", "503");
		assertThat(asMap(responses.get("200"))).containsKey("content");
		// The existing parse operation is unchanged.
		assertThat(effectiveSecurity("/v1/ai/tasks/parse", "post")).isEqualTo(List.of(Map.of("bearerAuth", List.of())));
		assertThat(responses("/v1/ai/tasks/parse", "post")).containsOnlyKeys("200");
	}

	/**
	 * Task hierarchy (D19, PR-T08a): a move to the root sends {@code parentTaskId: null} (the key stays required) and a
	 * parent whose children are all CANCELLED has {@code percent: null} (Q2), so the generated client must allow null.
	 */
	@Test
	void taskHierarchyNullableFieldsAreDocumentedAsNullable() {
		assertThat(property("TaskMoveRequest", "parentTaskId")).containsEntry("type", List.of("integer", "null"));
		assertThat(asList(schema("TaskMoveRequest").get("required"))).contains("parentTaskId", "version");
		assertThat(property("TaskMoveRequest", "version")).containsEntry("type", "integer");
		for (String progress : List.of("TaskProgressResponse", "TaskProgressView")) {
			assertThat(property(progress, "percent")).as(progress).containsEntry("type", List.of("integer", "null"));
			assertThat(property(progress, "total")).as(progress).containsEntry("type", "integer");
		}
	}

	@Test
	void serverBaseIsApiContextPath() {
		assertThat(docs.get("servers")).isEqualTo(List.of(Map.of("url", "/api")));
	}

	@Test
	void everyInternalReferenceResolves() {
		assertThat(unresolvedRefs(docs)).isEmpty();
	}

	// ---------- shared with OpenApiSnapshotExportTests ----------

	@SuppressWarnings("unchecked")
	static Map<String, Object> parse(String json) {
		return JsonMapper.builder().build().readValue(json, Map.class);
	}

	/** "METHOD path" for every operation in the document. */
	static Set<String> operations(Map<String, Object> document) {
		Set<String> result = new TreeSet<>();
		asMap(document.get("paths")).forEach((path, item) -> asMap(item).keySet().stream()
				.filter(HTTP_METHODS::contains)
				.forEach(method -> result.add(method.toUpperCase() + " " + path)));
		return result;
	}

	/** Every {@code $ref} that is not a local pointer to an existing node of the document. */
	static List<String> unresolvedRefs(Map<String, Object> document) {
		List<String> refs = new ArrayList<>();
		collectRefs(document, refs);
		assertThat(refs).as("document has internal references").isNotEmpty();
		return refs.stream().filter(ref -> !resolves(document, ref)).distinct().toList();
	}

	private static void collectRefs(Object node, List<String> refs) {
		if (node instanceof Map<?, ?> map) {
			map.forEach((key, value) -> {
				if ("$ref".equals(key) && value instanceof String ref) {
					refs.add(ref);
				} else {
					collectRefs(value, refs);
				}
			});
		} else if (node instanceof List<?> list) {
			list.forEach(item -> collectRefs(item, refs));
		}
	}

	private static boolean resolves(Map<String, Object> document, String ref) {
		if (!ref.startsWith("#/")) {
			return false;
		}
		Object current = document;
		for (String token : ref.substring(2).split("/")) {
			String key = token.replace("~1", "/").replace("~0", "~");
			if (!(current instanceof Map<?, ?> map) || !map.containsKey(key)) {
				return false;
			}
			current = map.get(key);
		}
		return true;
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Object> asMap(Object value) {
		assertThat(value).isInstanceOf(Map.class);
		return (Map<String, Object>) value;
	}

	@SuppressWarnings("unchecked")
	private static List<Object> asList(Object value) {
		assertThat(value).isInstanceOf(List.class);
		return (List<Object>) value;
	}

	private Map<String, Object> operation(String path, String method) {
		return asMap(asMap(asMap(docs.get("paths")).get(path)).get(method));
	}

	private Map<String, Object> schema(String name) {
		return asMap(asMap(asMap(docs.get("components")).get("schemas")).get(name));
	}

	private Map<String, Object> property(String schemaName, String property) {
		return asMap(asMap(schema(schemaName).get("properties")).get(property));
	}

	private Map<String, Object> responses(String path, String method) {
		return asMap(operation(path, method).get("responses"));
	}

	/** Operation-level security if declared, otherwise the document-level default. */
	private Object effectiveSecurity(String path, String method) {
		Map<String, Object> op = operation(path, method);
		return op.containsKey("security") ? op.get("security") : docs.get("security");
	}
}
