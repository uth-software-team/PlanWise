package group16.webapp.modules.group;

import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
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
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * WP-2b read-only group task list and detail through the real API (H2, real JWTs, real GroupAccessApi). The caller
 * created by AuthenticatedMvcTest leads the group; B is a MEMBER and C an outsider.
 */
class GroupTaskControllerTests extends AuthenticatedMvcTest {

	private static final String LEADER_EMAIL = "caller@example.com";

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private JwtService jwtService;

	@Autowired
	private TeamGroupRepository groupRepository;

	@Autowired
	private GroupMemberRepository memberRepository;

	@Autowired
	private TaskRepository taskRepository;

	@Autowired
	private TaskAssignmentRepository assignmentRepository;

	@Autowired
	private JdbcTemplate jdbc;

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
		jdbc.update("DELETE FROM task_assignments");
		jdbc.update("DELETE FROM tasks");
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		extraUserIds.clear();
	}

	// ---------- list ----------

	@Test
	void leaderAndMemberSeeUnassignedAssignedAndCompletedTasksNewestFirst() throws Exception {
		Long unassigned = task(group, "Unassigned", TaskStatus.TODO);
		Long completed = task(group, "Completed", TaskStatus.COMPLETED);
		Long assigned = task(group, "Assigned", TaskStatus.IN_PROGRESS);
		assign(assigned, memberB);

		for (User viewer : List.of(leader, memberB)) {
			callAs(viewer, "/v1/groups/" + group.getId() + "/tasks")
					.andExpect(status().isOk())
					.andExpect(jsonPath("$.data.content", hasSize(3)))
					.andExpect(jsonPath("$.data.totalElements").value(3))
					.andExpect(jsonPath("$.data.content[0].id").value(assigned))
					.andExpect(jsonPath("$.data.content[0].assignee.userId").value(memberB.getId()))
					.andExpect(jsonPath("$.data.content[0].assignee.displayName").value(memberB.getFullName()))
					.andExpect(jsonPath("$.data.content[0].assignee.assignmentStatus").value("PENDING"))
					.andExpect(jsonPath("$.data.content[1].id").value(completed))
					.andExpect(jsonPath("$.data.content[1].status").value("COMPLETED"))
					.andExpect(jsonPath("$.data.content[1].assignee").value(nullValue()))
					.andExpect(jsonPath("$.data.content[2].id").value(unassigned))
					.andExpect(jsonPath("$.data.content[2].assignee").value(nullValue()));
		}
	}

	@Test
	void listExposesOnlyTheApprovedFields() throws Exception {
		Long id = task(group, "Fields", TaskStatus.TODO);
		assign(id, memberB);

		callAs(leader, "/v1/groups/" + group.getId() + "/tasks")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content[0].title").value("Fields"))
				.andExpect(jsonPath("$.data.content[0].priority").value("HIGH"))
				.andExpect(jsonPath("$.data.content[0].estimatedDurationMinutes").value(45))
				.andExpect(jsonPath("$.data.content[0].deadline").isNotEmpty())
				.andExpect(jsonPath("$.data.content[0].description").doesNotExist())
				.andExpect(jsonPath("$.data.content[0].ownerUserId").doesNotExist())
				.andExpect(jsonPath("$.data.content[0].version").doesNotExist())
				.andExpect(jsonPath("$.data.content[0].assignee.email").doesNotExist())
				.andExpect(jsonPath("$.data.content[0].assignee.declineReason").doesNotExist())
				.andExpect(jsonPath("$.data.content[0].assignee.assignedByUserId").doesNotExist());
	}

	@Test
	void deletedAndOtherGroupAndPersonalTasksAreNotListed() throws Exception {
		Long visible = task(group, "Visible", TaskStatus.TODO);
		Long deleted = task(group, "Deleted", TaskStatus.TODO);
		jdbc.update("UPDATE tasks SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", deleted);
		TeamGroup other = groupRepository.save(new TeamGroup(outsider.getId(), "Other", ""));
		addMember(other, outsider, GroupRole.LEADER);
		task(other, "Other group", TaskStatus.TODO);
		personalTask(leader, "Personal");

		callAs(leader, "/v1/groups/" + group.getId() + "/tasks")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content", hasSize(1)))
				.andExpect(jsonPath("$.data.content[0].id").value(visible));
	}

	@Test
	void paginationReturnsEveryTaskOnceAcrossPages() throws Exception {
		Set<Long> created = new HashSet<>();
		for (int i = 0; i < 5; i++) {
			created.add(task(group, "T" + i, TaskStatus.TODO));
		}

		Set<Long> seen = new HashSet<>();
		int rows = 0;
		for (int page = 0; page < 3; page++) {
			String body = callAs(leader, "/v1/groups/" + group.getId() + "/tasks?page=" + page + "&size=2")
					.andExpect(status().isOk())
					.andExpect(jsonPath("$.data.page").value(page))
					.andExpect(jsonPath("$.data.size").value(2))
					.andExpect(jsonPath("$.data.totalElements").value(5))
					.andExpect(jsonPath("$.data.totalPages").value(3))
					.andReturn().getResponse().getContentAsString();
			List<Number> ids = com.jayway.jsonpath.JsonPath.read(body, "$.data.content[*].id");
			rows += ids.size();
			ids.forEach(n -> seen.add(n.longValue()));
		}
		org.assertj.core.api.Assertions.assertThat(rows).isEqualTo(5);
		org.assertj.core.api.Assertions.assertThat(seen).isEqualTo(created);
	}

	@ParameterizedTest
	@ValueSource(strings = {"size=0", "size=101", "page=-1"})
	void invalidPagingIs400(String query) throws Exception {
		callAs(leader, "/v1/groups/" + group.getId() + "/tasks?" + query)
				.andExpect(status().isBadRequest());
	}

	// ---------- detail ----------

	@Test
	void detailReturnsDescriptionAndAssignee() throws Exception {
		Long id = task(group, "Detail", TaskStatus.TODO);
		assign(id, memberB);
		jdbc.update("UPDATE task_assignments SET status = 'ACCEPTED', responded_at = CURRENT_TIMESTAMP");

		callAs(memberB, "/v1/groups/" + group.getId() + "/tasks/" + id)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(id))
				.andExpect(jsonPath("$.data.title").value("Detail"))
				.andExpect(jsonPath("$.data.description").value("Description of Detail"))
				.andExpect(jsonPath("$.data.status").value("TODO"))
				.andExpect(jsonPath("$.data.assignee.userId").value(memberB.getId()))
				.andExpect(jsonPath("$.data.assignee.assignmentStatus").value("ACCEPTED"))
				.andExpect(jsonPath("$.data.assignee.email").doesNotExist())
				.andExpect(jsonPath("$.data.ownerUserId").doesNotExist());
	}

	@Test
	void detailOfUnassignedTaskHasNullAssignee() throws Exception {
		Long id = task(group, "Free", TaskStatus.COMPLETED);

		callAs(leader, "/v1/groups/" + group.getId() + "/tasks/" + id)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.assignee").value(nullValue()));
	}

	@Test
	void detailOfWrongGroupPersonalDeletedOrMissingTaskIs404() throws Exception {
		TeamGroup other = groupRepository.save(new TeamGroup(outsider.getId(), "Other", ""));
		addMember(other, outsider, GroupRole.LEADER);
		Long otherGroupTask = task(other, "Other", TaskStatus.TODO);
		Long personal = personalTask(leader, "Personal");
		Long deleted = task(group, "Deleted", TaskStatus.TODO);
		jdbc.update("UPDATE tasks SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", deleted);

		for (Long id : List.of(otherGroupTask, personal, deleted, 999_999L)) {
			callAs(leader, "/v1/groups/" + group.getId() + "/tasks/" + id)
					.andExpect(status().isNotFound())
					.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		}
	}

	// ---------- access ----------

	@Test
	void outsiderIsForbiddenOnListAndDetail() throws Exception {
		Long id = task(group, "Secret", TaskStatus.TODO);

		callAs(outsider, "/v1/groups/" + group.getId() + "/tasks")
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("FORBIDDEN"));
		callAs(outsider, "/v1/groups/" + group.getId() + "/tasks/" + id)
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("FORBIDDEN"));
	}

	@Test
	void formerMemberIsForbiddenOnListAndDetail() throws Exception {
		Long id = task(group, "Secret", TaskStatus.TODO);
		jdbc.update("UPDATE group_members SET status = 'INACTIVE', left_at = CURRENT_TIMESTAMP WHERE user_id = ?",
				memberB.getId());

		callAs(memberB, "/v1/groups/" + group.getId() + "/tasks").andExpect(status().isForbidden());
		callAs(memberB, "/v1/groups/" + group.getId() + "/tasks/" + id).andExpect(status().isForbidden());
	}

	@Test
	void missingGroupIs404AndAnonymousIs401() throws Exception {
		callAs(leader, "/v1/groups/999999/tasks").andExpect(status().isNotFound());
		callAs(leader, "/v1/groups/999999/tasks/1").andExpect(status().isNotFound());
		mockMvc.perform(get("/v1/groups/" + group.getId() + "/tasks")).andExpect(status().isUnauthorized());
	}

	@Test
	void deactivatedCallerIs401() throws Exception {
		leader.deactivate();
		userRepository.save(leader);

		callAs(leader, "/v1/groups/" + group.getId() + "/tasks").andExpect(status().isUnauthorized());
	}

	// ---------- regression: assignee no longer an ACTIVE member ----------

	@ParameterizedTest
	@ValueSource(strings = {"PENDING", "ACCEPTED"})
	void formerMemberAssigneeIsNullInListAndDetailButTaskStaysVisible(String assignmentStatus) throws Exception {
		User memberC = newUser("c@example.com");
		addMember(group, memberC, GroupRole.MEMBER);
		Long leftTask = task(group, "Assigned to B (left)", TaskStatus.TODO);
		Long stayTask = task(group, "Assigned to C (stays)", TaskStatus.TODO);
		assign(leftTask, memberB);
		assign(stayTask, memberC);
		if ("ACCEPTED".equals(assignmentStatus)) {
			jdbc.update("UPDATE task_assignments SET status = 'ACCEPTED', responded_at = CURRENT_TIMESTAMP");
		}
		// B leaves: the assignment row stays PENDING/ACCEPTED (read-time filter only, D18).
		jdbc.update("UPDATE group_members SET status = 'INACTIVE', left_at = CURRENT_TIMESTAMP WHERE user_id = ?",
				memberB.getId());

		callAs(leader, "/v1/groups/" + group.getId() + "/tasks")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content", hasSize(2)))
				.andExpect(jsonPath("$.data.content[0].id").value(stayTask))
				.andExpect(jsonPath("$.data.content[0].assignee.userId").value(memberC.getId()))
				.andExpect(jsonPath("$.data.content[0].assignee.assignmentStatus").value(assignmentStatus))
				.andExpect(jsonPath("$.data.content[1].id").value(leftTask))
				.andExpect(jsonPath("$.data.content[1].assignee").value(nullValue()));
		callAs(leader, "/v1/groups/" + group.getId() + "/tasks/" + leftTask)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(leftTask))
				.andExpect(jsonPath("$.data.assignee").value(nullValue()));
		org.assertj.core.api.Assertions.assertThat(assignmentRepository.findAll())
				.extracting(a -> a.getStatus().name())
				.containsOnly(assignmentStatus);
	}

	// ---------- helpers ----------

	private Long task(TeamGroup g, String title, TaskStatus status) {
		TaskEntity t = new TaskEntity();
		t.setOwnerUserId(leader.getId());
		t.setGroupId(g.getId());
		fill(t, title, status);
		return taskRepository.saveAndFlush(t).getId();
	}

	private Long personalTask(User owner, String title) {
		TaskEntity t = new TaskEntity();
		t.setOwnerUserId(owner.getId());
		fill(t, title, TaskStatus.TODO);
		return taskRepository.saveAndFlush(t).getId();
	}

	private static void fill(TaskEntity t, String title, TaskStatus status) {
		t.setTitle(title);
		t.setDescription("Description of " + title);
		t.setDeadline(Instant.now().plus(3, ChronoUnit.DAYS));
		t.setPriority(TaskPriority.HIGH);
		t.setCategory(TaskCategory.STUDY);
		t.setEstimatedDurationMinutes(45);
		t.setStatus(status);
	}

	private void assign(Long taskId, User assignee) {
		assignmentRepository.saveAndFlush(new TaskAssignment(taskId, assignee.getId(), leader.getId()));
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

	private ResultActions callAs(User user, String uri) throws Exception {
		return mockMvc.perform(get(uri)
				.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(user).value()));
	}
}
