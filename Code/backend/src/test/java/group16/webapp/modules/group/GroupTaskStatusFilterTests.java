package group16.webapp.modules.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/**
 * Group dashboard drill-down: {@code GET /v1/groups/{groupId}/tasks?status=} on H2 through the real API. Every
 * filtered {@code totalElements} equals the matching Group Dashboard count on the same fixture (Total includes
 * cancelled tasks, a task with several assignments counts once, deleted and personal tasks never count), and the
 * filter is applied before pagination. The caller created by AuthenticatedMvcTest leads the group.
 */
class GroupTaskStatusFilterTests extends AuthenticatedMvcTest {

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
	private User former;
	private TeamGroup group;
	private final List<Long> todo = new ArrayList<>();
	private final List<Long> inProgress = new ArrayList<>();
	private final List<Long> completed = new ArrayList<>();
	private final List<Long> cancelled = new ArrayList<>();

	@BeforeEach
	void seed() {
		leader = userRepository.findByEmail("caller@example.com").orElseThrow();
		memberB = newUser("b@example.com");
		outsider = newUser("outsider@example.com");
		former = newUser("former@example.com");
		group = groupRepository.save(new TeamGroup(leader.getId(), "Team A", ""));
		addMember(group, leader, GroupRole.LEADER);
		addMember(group, memberB, GroupRole.MEMBER);
		addMember(group, former, GroupRole.MEMBER);

		for (int i = 1; i <= 3; i++) {
			todo.add(task(group, "Todo " + i, TaskStatus.TODO));
		}
		for (int i = 1; i <= 2; i++) {
			inProgress.add(task(group, "Doing " + i, TaskStatus.IN_PROGRESS));
			completed.add(task(group, "Done " + i, TaskStatus.COMPLETED));
			cancelled.add(task(group, "Cancelled " + i, TaskStatus.CANCELLED));
		}
		// One task with a full assignment history is still one task; deleted and personal tasks are out of scope.
		Long reassigned = todo.get(0);
		assign(reassigned, former, "REVOKED");
		assign(reassigned, memberB, "REVOKED");
		assign(reassigned, memberB, "ACCEPTED");
		Long deleted = task(group, "Deleted", TaskStatus.TODO);
		jdbc.update("UPDATE tasks SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", deleted);
		personalTask(leader, "Personal");

		GroupMember membership = memberRepository.findByGroupIdAndUserId(group.getId(), former.getId()).orElseThrow();
		membership.deactivate(Instant.now());
		memberRepository.saveAndFlush(membership);
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM task_assignments");
		jdbc.update("DELETE FROM tasks");
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		extraUserIds.clear();
	}

	@Test
	void everyFilteredTotalMatchesItsGroupDashboardCountOnTheSameFixture() throws Exception {
		JsonNode dashboard = json(callAs(memberB, "/v1/groups/" + group.getId() + "/dashboard")
				.andExpect(status().isOk())).get("data");
		assertThat(dashboard.get("totalTasks").asInt()).isEqualTo(9);

		assertThat(total(memberB, null)).isEqualTo(dashboard.get("totalTasks").asLong());
		assertThat(total(memberB, TaskStatus.TODO)).isEqualTo(dashboard.get("todo").asLong()).isEqualTo(3);
		assertThat(total(memberB, TaskStatus.IN_PROGRESS)).isEqualTo(dashboard.get("inProgress").asLong()).isEqualTo(2);
		assertThat(total(memberB, TaskStatus.COMPLETED)).isEqualTo(dashboard.get("completed").asLong()).isEqualTo(2);
		assertThat(total(memberB, TaskStatus.CANCELLED)).isEqualTo(dashboard.get("cancelled").asLong()).isEqualTo(2);
		// The Leader sees the same scope.
		assertThat(total(leader, TaskStatus.TODO)).isEqualTo(3);
	}

	@Test
	void eachStatusListsOnlyItsTasksAndTheUnfilteredListIsUnchanged() throws Exception {
		assertThat(ids(memberB, TaskStatus.TODO)).containsExactlyElementsOf(desc(todo));
		assertThat(ids(memberB, TaskStatus.IN_PROGRESS)).containsExactlyElementsOf(desc(inProgress));
		assertThat(ids(memberB, TaskStatus.COMPLETED)).containsExactlyElementsOf(desc(completed));
		assertThat(ids(memberB, TaskStatus.CANCELLED)).containsExactlyElementsOf(desc(cancelled));

		List<Long> all = new ArrayList<>();
		all.addAll(todo);
		all.addAll(inProgress);
		all.addAll(completed);
		all.addAll(cancelled);
		// Cancelled tasks are in Total; the order is the existing newest id first.
		assertThat(ids(memberB, null)).containsExactlyElementsOf(desc(all));
		callAs(memberB, "/v1/groups/" + group.getId() + "/tasks")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.totalElements").value(9));
	}

	@Test
	void theFilterAppliesBeforePagination() throws Exception {
		List<Long> expected = desc(todo);
		callAs(memberB, "/v1/groups/" + group.getId() + "/tasks?status=TODO&size=2&page=0")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content", hasSize(2)))
				.andExpect(jsonPath("$.data.content[0].id").value(expected.get(0)))
				.andExpect(jsonPath("$.data.content[1].id").value(expected.get(1)))
				.andExpect(jsonPath("$.data.totalElements").value(3))
				.andExpect(jsonPath("$.data.totalPages").value(2))
				.andExpect(jsonPath("$.data.last").value(false));
		callAs(memberB, "/v1/groups/" + group.getId() + "/tasks?status=TODO&size=2&page=1")
				.andExpect(jsonPath("$.data.content", hasSize(1)))
				.andExpect(jsonPath("$.data.content[0].id").value(expected.get(2)))
				.andExpect(jsonPath("$.data.content[0].status").value("TODO"))
				.andExpect(jsonPath("$.data.last").value(true));
		// A status page past the end is empty but keeps its own total, not the group's.
		callAs(memberB, "/v1/groups/" + group.getId() + "/tasks?status=CANCELLED&size=2&page=5")
				.andExpect(jsonPath("$.data.content", hasSize(0)))
				.andExpect(jsonPath("$.data.totalElements").value(2));
	}

	@Test
	void anInvalidStatusIsRejectedAndOutsidersAndFormerMembersStayForbidden() throws Exception {
		for (String bad : List.of("DONE", "OVERDUE", "IN%20PROGRESS", "CANCELED")) {
			callAs(memberB, "/v1/groups/" + group.getId() + "/tasks?status=" + bad)
					.andExpect(status().isBadRequest());
		}
		for (String query : List.of("", "?status=TODO", "?status=CANCELLED")) {
			callAs(outsider, "/v1/groups/" + group.getId() + "/tasks" + query).andExpect(status().isForbidden());
			callAs(former, "/v1/groups/" + group.getId() + "/tasks" + query).andExpect(status().isForbidden());
		}
		callAs(leader, "/v1/groups/999999/tasks?status=TODO").andExpect(status().isNotFound());
		mockMvc.perform(get("/v1/groups/" + group.getId() + "/tasks?status=TODO")).andExpect(status().isUnauthorized());
	}

	// ------------------------------------------------------------------------------------------------ helpers

	private long total(User viewer, TaskStatus status) throws Exception {
		return json(callAs(viewer, "/v1/groups/" + group.getId() + "/tasks" + query(status, 100)))
				.get("data").get("totalElements").asLong();
	}

	private List<Long> ids(User viewer, TaskStatus status) throws Exception {
		List<Long> ids = new ArrayList<>();
		json(callAs(viewer, "/v1/groups/" + group.getId() + "/tasks" + query(status, 100)))
				.get("data").get("content").forEach(n -> ids.add(n.get("id").asLong()));
		return ids;
	}

	private static String query(TaskStatus status, int size) {
		return "?size=" + size + (status == null ? "" : "&status=" + status);
	}

	private static List<Long> desc(List<Long> ids) {
		return ids.stream().sorted((a, b) -> Long.compare(b, a)).toList();
	}

	private static JsonNode json(ResultActions actions) throws Exception {
		return JsonMapper.builder().build().readTree(actions.andReturn().getResponse().getContentAsString());
	}

	private Long task(TeamGroup g, String title, TaskStatus status) {
		TaskEntity t = new TaskEntity();
		t.setOwnerUserId(leader.getId());
		t.setGroupId(g.getId());
		fill(t, title, status);
		return taskRepository.saveAndFlush(t).getId();
	}

	private void personalTask(User owner, String title) {
		TaskEntity t = new TaskEntity();
		t.setOwnerUserId(owner.getId());
		fill(t, title, TaskStatus.TODO);
		taskRepository.saveAndFlush(t);
	}

	private static void fill(TaskEntity t, String title, TaskStatus status) {
		t.setTitle(title);
		t.setDescription("");
		t.setDeadline(Instant.now().plus(3, ChronoUnit.DAYS));
		t.setPriority(TaskPriority.HIGH);
		t.setCategory(TaskCategory.STUDY);
		t.setEstimatedDurationMinutes(45);
		t.setStatus(status);
	}

	private void assign(Long taskId, User assignee, String statusName) {
		TaskAssignment a = assignmentRepository.saveAndFlush(new TaskAssignment(taskId, assignee.getId(),
				leader.getId()));
		jdbc.update("UPDATE task_assignments SET status = ? WHERE id = ?", statusName, a.getId());
	}

	private User newUser(String email) {
		User user = userRepository.save(new User(email, "$2a$10$hash", "User " + email, null));
		extraUserIds.add(user.getId());
		return user;
	}

	private void addMember(TeamGroup g, User user, GroupRole role) {
		memberRepository.save(new GroupMember(g.getId(), user.getId(), role,
				Instant.now().truncatedTo(ChronoUnit.MILLIS).minusSeconds(5)));
	}

	private ResultActions callAs(User user, String uri) throws Exception {
		return mockMvc.perform(get(uri).header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(user).value()));
	}
}
