package group16.webapp.modules.dashboard;

import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.modules.assignment.entity.AssignmentHistory;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.AssignmentHistoryRepository;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.modules.task.api.TaskApi;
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

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.stream.LongStream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Q6 (D19) on H2 through the real API: the personal and group dashboards count leaf tasks only. A task with a
 * non-deleted child is a parent and is left out of the summary numbers, the drill-down list, the group status counts,
 * the completion rate and the completions per member; a parent whose children are all deleted is a leaf again.
 */
class DashboardLeafCountsTests extends AuthenticatedMvcTest {

	@Autowired private UserRepository userRepository;
	@Autowired private JwtService jwtService;
	@Autowired private TeamGroupRepository groupRepository;
	@Autowired private GroupMemberRepository memberRepository;
	@Autowired private TaskRepository taskRepository;
	@Autowired private TaskAssignmentRepository assignmentRepository;
	@Autowired private AssignmentHistoryRepository historyRepository;
	@Autowired private TaskApi taskApi;
	@Autowired private JdbcTemplate jdbc;

	private final List<Long> extraUserIds = new ArrayList<>();

	private User me;
	private User memberB;
	private User memberC;
	private TeamGroup group;

	@BeforeEach
	void seed() {
		me = userRepository.findByEmail("caller@example.com").orElseThrow();
		memberB = newUser("leaf-b@example.com");
		memberC = newUser("leaf-c@example.com");
		group = groupRepository.save(new TeamGroup(me.getId(), "Leaf team", ""));
		addMember(group, me, GroupRole.LEADER);
		addMember(group, memberB, GroupRole.MEMBER);
		addMember(group, memberC, GroupRole.MEMBER);
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM assignment_history");
		jdbc.update("DELETE FROM task_assignments");
		jdbc.update("DELETE FROM tasks WHERE parent_task_id IS NOT NULL");
		jdbc.update("DELETE FROM tasks");
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		extraUserIds.clear();
	}

	@Test
	void personalSummaryAndDrillDownCountLeavesOnly() throws Exception {
		Long parent = task(null, null, "Parent", TaskStatus.IN_PROGRESS);
		Long doneChild = task(null, parent, "Child done", TaskStatus.COMPLETED);
		Long doingChild = task(null, parent, "Child doing", TaskStatus.IN_PROGRESS);
		Long root = task(null, null, "Root leaf", TaskStatus.TODO);
		// An accepted group parent is a parent too: only its accepted leaf counts.
		Long groupParent = task(group, null, "Group parent", TaskStatus.IN_PROGRESS);
		Long groupChild = task(group, groupParent, "Group child", TaskStatus.TODO);
		assign(groupParent, me, "ACCEPTED");
		assign(groupChild, me, "ACCEPTED");

		callAs(me, "/v1/dashboard/summary")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.total").value(4))
				.andExpect(jsonPath("$.data.completed").value(1))
				.andExpect(jsonPath("$.data.inProgress").value(1));
		callAs(me, "/v1/dashboard/tasks?metric=TOTAL&size=100")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content[*].taskId", containsInAnyOrder(
						doneChild.intValue(), doingChild.intValue(), root.intValue(), groupChild.intValue())));
		callAs(me, "/v1/dashboard/tasks?metric=IN_PROGRESS&size=100")
				.andExpect(jsonPath("$.data.content", hasSize(1)))
				.andExpect(jsonPath("$.data.content[0].taskId").value(doingChild.intValue()));
	}

	@Test
	void aParentWhoseChildrenAreAllDeletedCountsAsALeafAgain() throws Exception {
		Long parent = task(null, null, "Former parent", TaskStatus.IN_PROGRESS);
		Long child = task(null, parent, "Deleted child", TaskStatus.TODO);
		TaskEntity deleted = taskRepository.findById(child).orElseThrow();
		deleted.setDeletedAt(Instant.now());
		taskRepository.saveAndFlush(deleted);

		callAs(me, "/v1/dashboard/summary")
				.andExpect(jsonPath("$.data.total").value(1))
				.andExpect(jsonPath("$.data.inProgress").value(1));
		Long groupParent = task(group, null, "Group former parent", TaskStatus.TODO);
		Long groupChild = task(group, groupParent, "Group deleted child", TaskStatus.TODO);
		TaskEntity deletedGroupChild = taskRepository.findById(groupChild).orElseThrow();
		deletedGroupChild.setDeletedAt(Instant.now());
		taskRepository.saveAndFlush(deletedGroupChild);
		callAs(me, "/v1/groups/" + group.getId() + "/dashboard")
				.andExpect(jsonPath("$.data.totalTasks").value(1))
				.andExpect(jsonPath("$.data.todo").value(1));
	}

	@Test
	void groupCountsRateAndCompletionsLeaveParentsOut() throws Exception {
		Long parent = task(group, null, "Parent", TaskStatus.COMPLETED);
		Long doneChild = task(group, parent, "Child done", TaskStatus.COMPLETED);
		task(group, parent, "Child cancelled", TaskStatus.CANCELLED);
		task(group, null, "Leaf todo", TaskStatus.TODO);
		TaskAssignment parentAssignment = assign(parent, memberB, "ACCEPTED");
		TaskAssignment childAssignment = assign(doneChild, memberC, "ACCEPTED");
		history(parentAssignment, parent, memberB, "TASK_COMPLETED");
		history(childAssignment, doneChild, memberC, "TASK_COMPLETED");

		callAs(memberB, "/v1/groups/" + group.getId() + "/dashboard")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.totalTasks").value(3))
				.andExpect(jsonPath("$.data.todo").value(1))
				.andExpect(jsonPath("$.data.inProgress").value(0))
				.andExpect(jsonPath("$.data.completed").value(1))
				.andExpect(jsonPath("$.data.cancelled").value(1))
				.andExpect(jsonPath("$.data.completionDenominator").value(2))
				.andExpect(jsonPath("$.data.completionRate").value(0.5))
				// The parent's completion by B is not a leaf completion: only C's child is attributed.
				.andExpect(jsonPath("$.data.completedBy", hasSize(1)))
				.andExpect(jsonPath("$.data.completedBy[0].userId").value(memberC.getId()))
				.andExpect(jsonPath("$.data.completedBy[0].completedTasks").value(1))
				.andExpect(jsonPath("$.data.completedByFormerMembers").value(0))
				.andExpect(jsonPath("$.data.completedUnattributed").value(0));
	}

	@Test
	void parentTaskIdsSplitsLargeInputsAndIgnoresNulls() {
		Long parent = task(null, null, "Parent", TaskStatus.TODO);
		task(null, parent, "Child", TaskStatus.TODO);
		Long leaf = task(null, null, "Leaf", TaskStatus.TODO);
		// More ids than one lookup statement takes, the real ones at both ends.
		List<Long> ids = new ArrayList<>(LongStream.rangeClosed(1_000_000L, 1_002_500L).boxed().toList());
		ids.add(0, leaf);
		ids.add(null);
		ids.add(parent);

		assertThat(taskApi.parentTaskIds(ids)).isEqualTo(Set.of(parent));
		assertThat(taskApi.parentTaskIds(List.of())).isEmpty();
		assertThat(taskApi.parentTaskIds(null)).isEmpty();
	}

	// ------------------------------------------------------------------------------------------------ helpers

	private Long task(TeamGroup g, Long parentTaskId, String title, TaskStatus status) {
		TaskEntity t = new TaskEntity();
		t.setOwnerUserId(me.getId());
		t.setGroupId(g == null ? null : g.getId());
		t.setParentTaskId(parentTaskId);
		t.setTitle(title);
		t.setDescription("");
		t.setDeadline(Instant.now().plus(30, ChronoUnit.DAYS));
		t.setPriority(TaskPriority.HIGH);
		t.setCategory(TaskCategory.STUDY);
		t.setEstimatedDurationMinutes(45);
		t.setStatus(status);
		return taskRepository.saveAndFlush(t).getId();
	}

	/** Inserts the row in the given status, created after the membership so the admission is eligible. */
	private TaskAssignment assign(Long taskId, User assignee, String statusName) {
		TaskAssignment a = assignmentRepository.saveAndFlush(new TaskAssignment(taskId, assignee.getId(),
				me.getId()));
		jdbc.update("UPDATE task_assignments SET status = ? WHERE id = ?", statusName, a.getId());
		return assignmentRepository.findById(a.getId()).orElseThrow();
	}

	private void history(TaskAssignment assignment, Long taskId, User actor, String event) {
		String title = taskRepository.findById(taskId).map(TaskEntity::getTitle).orElse(null);
		historyRepository.saveAndFlush(new AssignmentHistory(assignment.getId(), 1, taskId, group.getId(),
				assignment.getAssigneeUserId(), event, Instant.now()).actor(actor.getId())
				.snapshot(title, group.getGroupName()));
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
