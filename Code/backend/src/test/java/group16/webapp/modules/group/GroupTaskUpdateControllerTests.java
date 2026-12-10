package group16.webapp.modules.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/**
 * WP-5 {@code PUT /v1/groups/{groupId}/tasks/{taskId}} and the Accept {@code taskVersion} contract through the real
 * API (H2, real JWTs). The caller created by AuthenticatedMvcTest leads the group; B is a MEMBER, C an outsider.
 */
class GroupTaskUpdateControllerTests extends AuthenticatedMvcTest {

	private static final String LEADER_EMAIL = "caller@example.com";

	@Autowired private UserRepository userRepository;
	@Autowired private JwtService jwtService;
	@Autowired private TeamGroupRepository groupRepository;
	@Autowired private GroupMemberRepository memberRepository;
	@Autowired private TaskRepository taskRepository;
	@Autowired private TaskAssignmentRepository assignmentRepository;
	@Autowired private JdbcTemplate jdbc;

	private final List<Long> extraUserIds = new ArrayList<>();
	private User leader;
	private User memberB;
	private User outsider;
	private TeamGroup group;

	@BeforeEach
	void seed() {
		leader = userRepository.findByEmail(LEADER_EMAIL).orElseThrow();
		memberB = newUser("b@example.com");
		outsider = newUser("outsider@example.com");
		group = groupRepository.save(new TeamGroup(leader.getId(), "Team A", ""));
		addMember(group, leader, GroupRole.LEADER);
		addMember(group, memberB, GroupRole.MEMBER);
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM notifications");
		jdbc.update("DELETE FROM task_reference_links");
		jdbc.update("DELETE FROM assignment_history");
		jdbc.update("DELETE FROM task_assignments");
		jdbc.update("DELETE FROM tasks");
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		extraUserIds.clear();
	}

	// ---------- the contract ----------

	@Test
	void theLeaderReplacesTheContentAndTheDetailCarriesTheNewVersionLinksAndLabel() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		String body = body(0, "New title", "Line one\r\nLine two", "null", "HIGH", "OTHER", "\"Lab\"", 90,
				"[{\"url\":\" https://b.example.com/x \",\"label\":\"  Spec \"},{\"url\":\"http://a.example.com\"}]");

		put(leader, id, body)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(id))
				.andExpect(jsonPath("$.data.title").value("New title"))
				.andExpect(jsonPath("$.data.description").value("Line one\nLine two"))
				.andExpect(jsonPath("$.data.deadline").value(nullValue()))
				.andExpect(jsonPath("$.data.taskVersion").value(1))
				.andExpect(jsonPath("$.data.category").value("OTHER"))
				.andExpect(jsonPath("$.data.categoryOtherLabel").value("Lab"))
				.andExpect(jsonPath("$.data.estimatedDurationMinutes").value(90))
				.andExpect(jsonPath("$.data.referenceLinks", hasSize(2)))
				.andExpect(jsonPath("$.data.referenceLinks[0].url").value("https://b.example.com/x"))
				.andExpect(jsonPath("$.data.referenceLinks[0].label").value("Spec"))
				.andExpect(jsonPath("$.data.referenceLinks[1].url").value("http://a.example.com"))
				.andExpect(jsonPath("$.data.reassign.required").value(false))
				.andExpect(jsonPath("$.data.reassign.remainingMinutesMin").value(1))
				.andExpect(jsonPath("$.data.reassign.remainingMinutesMax").value(90));
	}

	@Test
	void anOmittedDeadlineIs400AndAnExplicitNullClearsIt() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		String withoutDeadline = body(0, "T", "d", null, "HIGH", "STUDY", null, 45, "[]");

		put(leader, id, withoutDeadline)
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data.deadline").exists());
		assertThat(deadlineOf(id)).isNotNull();

		put(leader, id, body(0, "T", "d", "null", "HIGH", "STUDY", null, 45, "[]"))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.deadline").value(nullValue()));
		assertThat(deadlineOf(id)).isNull();
	}

	/** Audit TGE-10: estimatedDurationMinutes is at most 1440 (one day); 1440 itself is accepted. */
	@Test
	void anEstimateOver1440Is400AndChangesNothing() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);

		put(leader, id, body(0, "T", "d", "null", "HIGH", "STUDY", null, 1441, "[]"))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data.estimatedDurationMinutes").exists());
		assertThat(jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, id)).isZero();

		put(leader, id, body(0, "T", "d", "null", "HIGH", "STUDY", null, 1440, "[]"))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.estimatedDurationMinutes").value(1440));
	}

	@Test
	void everyOtherFieldIsRequired() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		put(leader, id, "{\"deadline\":null}")
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data.taskVersion").exists())
				.andExpect(jsonPath("$.data.title").exists())
				.andExpect(jsonPath("$.data.description").exists())
				.andExpect(jsonPath("$.data.priority").exists())
				.andExpect(jsonPath("$.data.category").exists())
				.andExpect(jsonPath("$.data.estimatedDurationMinutes").exists())
				.andExpect(jsonPath("$.data.referenceLinks").exists());
	}

	@Test
	void permissionsStatesAndVersions() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		String ok = body(0, "T", "d", "null", "HIGH", "STUDY", null, 45, "[]");

		put(memberB, id, ok).andExpect(status().isForbidden());
		put(outsider, id, ok).andExpect(status().isForbidden());
		anonymousPut(id, ok).andExpect(status().isUnauthorized());
		put(leader, 999_999L, ok).andExpect(status().isNotFound());

		TeamGroup other = groupRepository.save(new TeamGroup(outsider.getId(), "Other", ""));
		addMember(other, outsider, GroupRole.LEADER);
		Long foreign = taskIn(other, "Foreign", TaskCategory.STUDY, null);
		put(leader, foreign, ok).andExpect(status().isNotFound());
		put(outsider, foreign, ok).andExpect(status().isForbidden()); // URL group is not the task's group: 403 first

		put(leader, id, body(5, "T", "d", "null", "HIGH", "STUDY", null, 45, "[]"))
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("STALE_VERSION"));

		jdbc.update("UPDATE tasks SET status = 'COMPLETED' WHERE id = ?", id);
		put(leader, id, ok).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
	}

	@Test
	void aFormerLeaderIsForbidden() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		jdbc.update("UPDATE group_members SET role = 'MEMBER' WHERE user_id = ?", leader.getId());
		jdbc.update("UPDATE group_members SET role = 'LEADER' WHERE user_id = ?", memberB.getId());

		put(leader, id, body(0, "T", "d", "null", "HIGH", "STUDY", null, 45, "[]"))
				.andExpect(status().isForbidden());
		put(memberB, id, body(0, "T", "d", "null", "HIGH", "STUDY", null, 45, "[]"))
				.andExpect(status().isOk());
	}

	// ---------- OTHER label ----------

	@Test
	void theOtherLabelRules() throws Exception {
		Long standard = task("Std", TaskCategory.STUDY, null, 3);
		// Switching to OTHER needs a label.
		put(leader, standard, body(0, "Std", "", "null", "HIGH", "OTHER", null, 45, "[]"))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.categoryOtherLabel").exists());
		put(leader, standard, body(0, "Std", "", "null", "HIGH", "OTHER", "\"   \"", 45, "[]"))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.categoryOtherLabel").exists());
		// 80 characters pass, 81 do not (the normalizer test covers code points above the BMP).
		String eighty = "é".repeat(80);
		put(leader, standard, body(0, "Std", "", "null", "HIGH", "OTHER", "\"" + eighty + "\"", 45, "[]"))
				.andExpect(status().isOk()).andExpect(jsonPath("$.data.categoryOtherLabel").value(eighty));
		put(leader, standard, body(1, "Std", "", "null", "HIGH", "OTHER", "\"" + eighty + "x\"", 45, "[]"))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.categoryOtherLabel").exists());
		// A labeled OTHER task cannot lose its label while it stays OTHER.
		put(leader, standard, body(1, "Std", "", "null", "HIGH", "OTHER", null, 45, "[]"))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.categoryOtherLabel").exists());
		// A label for a standard category is rejected; switching to a standard category clears the stored label.
		put(leader, standard, body(1, "Std", "", "null", "HIGH", "WORK", "\"x\"", 45, "[]"))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.categoryOtherLabel").exists());
		put(leader, standard, body(1, "Std", "", "null", "HIGH", "WORK", null, 45, "[]"))
				.andExpect(status().isOk()).andExpect(jsonPath("$.data.categoryOtherLabel").value(nullValue()));
		assertThat(labelOf(standard)).isNull();
	}

	@Test
	void anExistingUnlabeledOtherTaskStaysEditableInOtherFields() throws Exception {
		Long legacy = task("Legacy", TaskCategory.OTHER, null, 3);

		put(leader, legacy, body(0, "Legacy renamed", "", "null", "HIGH", "OTHER", null, 45, "[]"))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.title").value("Legacy renamed"))
				.andExpect(jsonPath("$.data.category").value("OTHER"))
				.andExpect(jsonPath("$.data.categoryOtherLabel").value(nullValue()));
		// An explicit null label is the same as an omitted one.
		put(leader, legacy, body(1, "Legacy again", "", "null", "HIGH", "OTHER", "null", 45, "[]"))
				.andExpect(status().isOk());
	}

	// ---------- description and links ----------

	@Test
	void theDescriptionLimitAppliesToNewTextButNeverTruncatesLegacyText() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		String max = "a".repeat(5000);
		put(leader, id, body(0, "Old", max, "null", "HIGH", "STUDY", null, 45, "[]")).andExpect(status().isOk());
		put(leader, id, body(1, "Old", max + "b", "null", "HIGH", "STUDY", null, 45, "[]"))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.description").exists());

		// Legacy text over the limit (written before WP-5) is kept when the description itself is not edited.
		String legacy = "x".repeat(6000);
		jdbc.update("UPDATE tasks SET description = ? WHERE id = ?", legacy, id);
		put(leader, id, body(1, "Old renamed", legacy, "null", "HIGH", "STUDY", null, 45, "[]"))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.title").value("Old renamed"))
				.andExpect(jsonPath("$.data.description").value(legacy));
	}

	@Test
	void linkValidationReportsEachRow() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		String links = "[{\"url\":\"https://ok.example.com\"},{\"url\":\"ftp://x.example.com\"},"
				+ "{\"url\":\"https://user:pw@x.example.com\"},{\"url\":\"javascript:alert(1)\"},"
				+ "{\"url\":\"/relative\"},{\"url\":\"https://a b.example.com\"},{\"url\":\"\"},"
				+ "{\"url\":\"https://x.example.com/" + "p".repeat(2049) + "\"},"
				+ "{\"url\":\"https://ok.example.com\",\"label\":\"" + "l".repeat(121) + "\"}]";

		put(leader, id, body(0, "Old", "", "null", "HIGH", "STUDY", null, 45, links))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data['referenceLinks[0].url']").doesNotExist())
				.andExpect(jsonPath("$.data['referenceLinks[1].url']").exists())
				.andExpect(jsonPath("$.data['referenceLinks[2].url']").exists())
				.andExpect(jsonPath("$.data['referenceLinks[3].url']").exists())
				.andExpect(jsonPath("$.data['referenceLinks[4].url']").exists())
				.andExpect(jsonPath("$.data['referenceLinks[5].url']").exists())
				.andExpect(jsonPath("$.data['referenceLinks[6].url']").exists())
				.andExpect(jsonPath("$.data['referenceLinks[7].url']").exists())
				.andExpect(jsonPath("$.data['referenceLinks[8].label']").exists());
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM task_reference_links", Integer.class)).isZero();
	}

	@Test
	void atMostTenLinksAndTextLabelsAreStoredAsText() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		StringBuilder ten = new StringBuilder("[");
		for (int i = 0; i < 10; i++) {
			ten.append(i == 0 ? "" : ",").append("{\"url\":\"https://e.example.com/").append(i)
					.append("\",\"label\":\"<script>alert(1)</script>\"}");
		}
		ten.append("]");
		put(leader, id, body(0, "Old", "", "null", "HIGH", "STUDY", null, 45, ten.toString()))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.referenceLinks", hasSize(10)))
				.andExpect(jsonPath("$.data.referenceLinks[0].label").value("<script>alert(1)</script>"));

		String eleven = ten.substring(0, ten.length() - 1) + ",{\"url\":\"https://e.example.com/10\"}]";
		put(leader, id, body(1, "Old", "", "null", "HIGH", "STUDY", null, 45, eleven))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.referenceLinks").exists());
	}

	// ---------- detail for members and the reassign requirement ----------

	@Test
	void aPendingAssigneeReadsTheDetailWithTheVersionButNeverTheReassignRequirement() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		assignmentRepository.saveAndFlush(new TaskAssignment(id, memberB.getId(), leader.getId()));

		get(memberB, id)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.taskVersion").value(0))
				.andExpect(jsonPath("$.data.category").value("STUDY"))
				.andExpect(jsonPath("$.data.referenceLinks", hasSize(0)))
				.andExpect(jsonPath("$.data.assignee.assignmentStatus").value("PENDING"))
				.andExpect(jsonPath("$.data.reassign").value(nullValue()));
		get(leader, id).andExpect(jsonPath("$.data.reassign.remainingMinutesMax").value(45));
		get(outsider, id).andExpect(status().isForbidden());
	}

	@Test
	void theReassignRequirementFollowsTheMutationPolicy() throws Exception {
		Long fresh = task("Fresh", TaskCategory.STUDY, null, 3);
		Long started = task("Started", TaskCategory.STUDY, null, 3);
		jdbc.update("UPDATE tasks SET status = 'IN_PROGRESS' WHERE id = ?", started);

		get(leader, fresh).andExpect(jsonPath("$.data.reassign.required").value(false));
		get(leader, started)
				.andExpect(jsonPath("$.data.reassign.required").value(true))
				.andExpect(jsonPath("$.data.reassign.remainingMinutesMin").value(1))
				.andExpect(jsonPath("$.data.reassign.remainingMinutesMax").value(45));
		// The mutation rejects exactly what the requirement says is missing or not allowed.
		callAs(leader, HttpMethod.POST, "/v1/assignments",
				"{\"assigneeUserId\":" + memberB.getId() + ",\"taskId\":" + started + "}")
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.remainingMinutes").exists());
		callAs(leader, HttpMethod.POST, "/v1/assignments",
				"{\"assigneeUserId\":" + memberB.getId() + ",\"taskId\":" + fresh + ",\"remainingMinutes\":10}")
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.remainingMinutes").exists());
	}

	// ---------- Accept: taskVersion ----------

	@Test
	void acceptNeedsTheViewedVersionAndAStaleOneLeavesThePendingAssignmentAlone() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		Long assignment = assignmentRepository.saveAndFlush(
				new TaskAssignment(id, memberB.getId(), leader.getId())).getId();

		callAs(memberB, HttpMethod.POST, "/v1/assignments/" + assignment + "/accept", null)
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		callAs(memberB, HttpMethod.POST, "/v1/assignments/" + assignment + "/accept", "{}")
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.taskVersion").exists());

		put(leader, id, body(0, "Edited", "", "null", "HIGH", "STUDY", null, 45, "[]")).andExpect(status().isOk());

		callAs(memberB, HttpMethod.POST, "/v1/assignments/" + assignment + "/accept", "{\"taskVersion\":0}")
				.andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("STALE_VERSION"));
		assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, assignment))
				.isEqualTo("PENDING");
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM assignment_history WHERE assignment_id = ?",
				Integer.class, assignment)).isZero();

		callAs(memberB, HttpMethod.POST, "/v1/assignments/" + assignment + "/accept", "{\"taskVersion\":1}")
				.andExpect(status().isOk()).andExpect(jsonPath("$.data.assignmentStatus").value("ACCEPTED"));
	}

	@Test
	void theUpdateNotifiesOnlyTheCurrentRecipientAndNeverCarriesTheContent() throws Exception {
		Long id = task("Old", TaskCategory.STUDY, null, 3);
		assignmentRepository.saveAndFlush(new TaskAssignment(id, memberB.getId(), leader.getId()));

		put(leader, id, body(0, "A secret new title", "secret text", "null", "HIGH", "STUDY", null, 45, "[]"))
				.andExpect(status().isOk());

		List<String> texts = jdbc.queryForList("SELECT title || ' ' || content FROM notifications WHERE user_id = ? "
				+ "AND type = 'TASK_UPDATED'", String.class, memberB.getId());
		assertThat(texts).hasSize(1);
		assertThat(texts.get(0)).contains("title", "description").doesNotContain("secret");
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE type = 'TASK_UPDATED' "
				+ "AND user_id <> ?", Integer.class, memberB.getId())).isZero();
	}

	// ---------- helpers ----------

	private static String body(int version, String title, String description, String deadline, String priority,
			String category, String label, int estimate, String links) {
		StringBuilder b = new StringBuilder("{");
		b.append("\"taskVersion\":").append(version);
		b.append(",\"title\":\"").append(title).append('"');
		b.append(",\"description\":").append(jsonString(description));
		if (deadline != null) {
			b.append(",\"deadline\":").append(deadline);
		}
		b.append(",\"priority\":\"").append(priority).append('"');
		b.append(",\"category\":\"").append(category).append('"');
		if (label != null) {
			b.append(",\"categoryOtherLabel\":").append(label);
		}
		b.append(",\"estimatedDurationMinutes\":").append(estimate);
		b.append(",\"referenceLinks\":").append(links);
		return b.append('}').toString();
	}

	private static String jsonString(String s) {
		return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\r", "\\r").replace("\n", "\\n") + "\"";
	}

	private Long task(String title, TaskCategory category, String label, int days) {
		return taskIn(group, title, category, label, days);
	}

	private Long taskIn(TeamGroup g, String title, TaskCategory category, String label) {
		return taskIn(g, title, category, label, 3);
	}

	private Long taskIn(TeamGroup g, String title, TaskCategory category, String label, int days) {
		TaskEntity t = new TaskEntity();
		t.setOwnerUserId(leader.getId());
		t.setGroupId(g.getId());
		t.setTitle(title);
		t.setDescription("Description of " + title);
		t.setDeadline(Instant.now().plus(days, ChronoUnit.DAYS));
		t.setPriority(TaskPriority.HIGH);
		t.setCategory(category);
		t.setCategoryOtherLabel(label);
		t.setEstimatedDurationMinutes(45);
		t.setStatus(TaskStatus.TODO);
		return taskRepository.saveAndFlush(t).getId();
	}

	private Instant deadlineOf(Long id) {
		return taskRepository.findById(id).orElseThrow().getDeadline();
	}

	private String labelOf(Long id) {
		return jdbc.queryForObject("SELECT category_other_label FROM tasks WHERE id = ?", String.class, id);
	}

	private User newUser(String email) {
		User user = userRepository.save(new User(email, "$2a$10$hash", "User " + email, null));
		extraUserIds.add(user.getId());
		return user;
	}

	private void addMember(TeamGroup g, User user, GroupRole role) {
		memberRepository.save(new GroupMember(g.getId(), user.getId(), role,
				Instant.now().truncatedTo(ChronoUnit.MILLIS)));
	}

	private String bearer(User user) {
		return "Bearer " + jwtService.issue(user).value();
	}

	private ResultActions put(User user, Long taskId, String json) throws Exception {
		return callAs(user, HttpMethod.PUT, "/v1/groups/" + group.getId() + "/tasks/" + taskId, json);
	}

	private ResultActions anonymousPut(Long taskId, String json) throws Exception {
		return callAnonymous(HttpMethod.PUT, "/v1/groups/" + group.getId() + "/tasks/" + taskId, json);
	}

	private ResultActions get(User user, Long taskId) throws Exception {
		return callAs(user, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks/" + taskId, null);
	}

	private ResultActions callAs(User user, HttpMethod method, String uri, String jsonBody) throws Exception {
		MockHttpServletRequestBuilder builder = request(method, uri).header(HttpHeaders.AUTHORIZATION, bearer(user));
		if (jsonBody != null) {
			builder.contentType(MediaType.APPLICATION_JSON).content(jsonBody);
		}
		return mockMvc.perform(builder);
	}
}
