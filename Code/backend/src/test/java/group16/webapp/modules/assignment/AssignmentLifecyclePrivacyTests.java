package group16.webapp.modules.assignment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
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
 * Privacy of the WP-4 lifecycle data on the existing responses (H2, real JWTs). Reasons and lifecycle fields are
 * readable only by the current LEADER (group list) and by the affected assignee (inbox); the Group Task read
 * responses never carry them; a bystander and a former member read nothing; notifications carry no reason.
 */
class AssignmentLifecyclePrivacyTests extends AuthenticatedMvcTest {

	private static final String SECRET_REASON = "private-reason-for-the-leader";

	@Autowired private UserRepository userRepository;
	@Autowired private JwtService jwtService;
	@Autowired private TeamGroupRepository groupRepository;
	@Autowired private GroupMemberRepository memberRepository;
	@Autowired private JdbcTemplate jdbc;

	private final List<Long> extraUserIds = new ArrayList<>();
	private User leader;
	private User assignee;
	private User bystander;
	private TeamGroup group;

	@BeforeEach
	void seed() {
		leader = userRepository.findByEmail("caller@example.com").orElseThrow();
		assignee = newUser("assignee@example.com");
		bystander = newUser("bystander@example.com");
		group = groupRepository.save(new TeamGroup(leader.getId(), "Privacy", ""));
		addMember(leader, GroupRole.LEADER);
		addMember(assignee, GroupRole.MEMBER);
		addMember(bystander, GroupRole.MEMBER);
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM notifications");
		jdbc.update("DELETE FROM assignment_history");
		jdbc.update("DELETE FROM task_assignments");
		jdbc.update("DELETE FROM tasks");
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		extraUserIds.clear();
	}

	private long revokedAssignment() throws Exception {
		String body = callAuthenticated(HttpMethod.POST, "/v1/assignments",
				"{\"assigneeUserId\":" + assignee.getId() + ",\"newTask\":{\"groupId\":" + group.getId()
						+ ",\"title\":\"Report\",\"description\":\"\",\"priority\":\"HIGH\",\"category\":\"PROJECT\","
						+ "\"estimatedDurationMinutes\":60}}")
				.andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
		long id = ((Number) JsonPath.read(body, "$.data.id")).longValue();
		callAs(assignee, HttpMethod.POST, "/v1/assignments/" + id + "/accept", "{\"taskVersion\":0}").andExpect(status().isOk());
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + id + "/revoke", "{\"reason\":\"" + SECRET_REASON + "\"}")
				.andExpect(status().isOk());
		return id;
	}

	@Test
	void onlyTheLeaderAndTheAffectedAssigneeReadTheReason() throws Exception {
		long id = revokedAssignment();

		callAuthenticated(HttpMethod.GET, "/v1/assignments?groupId=" + group.getId(), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data[0].endedReasonText").value(SECRET_REASON))
				.andExpect(jsonPath("$.data[0].endedReasonCode").value("LEADER_REVOKED"));
		callAs(assignee, HttpMethod.GET, "/v1/assignments", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data[0].id").value(id))
				.andExpect(jsonPath("$.data[0].endedReasonText").value(SECRET_REASON));

		// A bystander sees nothing of it, neither in the inbox nor through the Leader's list.
		String inbox = callAs(bystander, HttpMethod.GET, "/v1/assignments", null)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data", hasSize(0)))
				.andReturn().getResponse().getContentAsString();
		assertThat(inbox).doesNotContain(SECRET_REASON);
		callAs(bystander, HttpMethod.GET, "/v1/assignments?groupId=" + group.getId(), null)
				.andExpect(status().isForbidden());
	}

	@Test
	void groupTaskReadResponsesCarryNoLifecycleData() throws Exception {
		long id = revokedAssignment();
		long taskId = jdbc.queryForObject("SELECT task_id FROM task_assignments WHERE id = ?", Long.class, id);

		for (User reader : List.of(assignee, bystander)) {
			String list = callAs(reader, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks", null)
					.andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
			String detail = callAs(reader, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks/" + taskId, null)
					.andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
			for (String json : List.of(list, detail)) {
				assertThat(json).doesNotContain(SECRET_REASON).doesNotContain("endedReason")
						.doesNotContain("budgetMinutes").doesNotContain("lifecycle");
			}
		}
	}

	@Test
	void notificationsNeverCarryTheReason() throws Exception {
		revokedAssignment();

		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE content LIKE ? OR title LIKE ?",
				Integer.class, "%" + SECRET_REASON + "%", "%" + SECRET_REASON + "%")).isZero();
		callAs(assignee, HttpMethod.GET, "/v1/notifications", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content[?(@.type=='ASSIGNMENT_REVOKED')]").isNotEmpty());
	}

	@Test
	void aFormerMemberReadsNeitherTheInboxRowsNorTheGroupTasks() throws Exception {
		long id = revokedAssignment();
		callAuthenticated(HttpMethod.DELETE, "/v1/groups/" + group.getId() + "/members/" + assignee.getId(), null)
				.andExpect(status().is2xxSuccessful());

		callAs(assignee, HttpMethod.GET, "/v1/assignments", null)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data", hasSize(0)));
		callAs(assignee, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks", null)
				.andExpect(status().isForbidden());
		callAs(assignee, HttpMethod.POST, "/v1/assignments/" + id + "/revoke", "{\"reason\":\"x\"}")
				.andExpect(status().isForbidden());
	}

	@Test
	void revokeWithoutAReasonIsRejected() throws Exception {
		long id = revokedAssignment();
		long taskId = jdbc.queryForObject("SELECT task_id FROM task_assignments WHERE id = ?", Long.class, id);
		callAuthenticated(HttpMethod.POST, "/v1/assignments", "{\"assigneeUserId\":" + assignee.getId()
				+ ",\"taskId\":" + taskId + "}").andExpect(status().isCreated());
		long second = jdbc.queryForObject("SELECT id FROM task_assignments WHERE task_id = ? AND status = 'PENDING'",
				Long.class, taskId);

		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + second + "/revoke", null)
				.andExpect(status().isBadRequest());
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + second + "/revoke", "{\"reason\":\"   \"}")
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, second))
				.isEqualTo("PENDING");
	}

	private User newUser(String email) {
		User user = userRepository.save(new User(email, "$2a$10$hash", "User " + email, null));
		extraUserIds.add(user.getId());
		return user;
	}

	private void addMember(User user, GroupRole role) {
		memberRepository.save(new GroupMember(group.getId(), user.getId(), role,
				Instant.now().truncatedTo(ChronoUnit.MILLIS)));
	}

	private ResultActions callAs(User user, HttpMethod method, String uri, String jsonBody) throws Exception {
		MockHttpServletRequestBuilder builder = request(method, uri)
				.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(user).value());
		if (jsonBody != null) {
			builder.contentType(MediaType.APPLICATION_JSON).content(jsonBody);
		}
		return mockMvc.perform(builder);
	}
}
