package group16.webapp.modules.dashboard;

import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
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

/**
 * WP-6a on H2 through the real API and real JWTs: the group dashboard (counts per task, cancelled outside the rate,
 * zero denominator, duplicate assignments counted once, attribution only from recorded events, member-only access) and
 * the two history reads (own scope, former member, Leader-only group view, stable paging, legacy rows, routing next to
 * {@code GET /v1/assignments/{id}}). The caller created by AuthenticatedMvcTest leads the group.
 */
class GroupDashboardAndHistoryApiTests extends AuthenticatedMvcTest {

	@Autowired private UserRepository userRepository;
	@Autowired private JwtService jwtService;
	@Autowired private TeamGroupRepository groupRepository;
	@Autowired private GroupMemberRepository memberRepository;
	@Autowired private TaskRepository taskRepository;
	@Autowired private TaskAssignmentRepository assignmentRepository;
	@Autowired private AssignmentHistoryRepository historyRepository;
	@Autowired private JdbcTemplate jdbc;

	private final List<Long> extraUserIds = new ArrayList<>();

	private User leader;
	private User memberB;
	private User memberC;
	private User former;
	private User outsider;
	private TeamGroup group;
	private TeamGroup otherGroup;

	@BeforeEach
	void seed() {
		leader = userRepository.findByEmail("caller@example.com").orElseThrow();
		memberB = newUser("b@example.com");
		memberC = newUser("c@example.com");
		former = newUser("former@example.com");
		outsider = newUser("outsider@example.com");
		group = groupRepository.save(new TeamGroup(leader.getId(), "Team A", ""));
		addMember(group, leader, GroupRole.LEADER);
		addMember(group, memberB, GroupRole.MEMBER);
		addMember(group, memberC, GroupRole.MEMBER);
		otherGroup = groupRepository.save(new TeamGroup(outsider.getId(), "Team Z", ""));
		addMember(otherGroup, outsider, GroupRole.LEADER);
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM assignment_history");
		jdbc.update("DELETE FROM task_assignments");
		jdbc.update("DELETE FROM tasks");
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		extraUserIds.clear();
	}

	// ------------------------------------------------------------------------------------- group dashboard

	@Test
	void countsPerTaskKeepCancelledOutsideTheRateAndCountDuplicateAssignmentsOnce() throws Exception {
		task(group, "Todo", TaskStatus.TODO);
		Long inProgress = task(group, "Doing", TaskStatus.IN_PROGRESS);
		Long done = task(group, "Done", TaskStatus.COMPLETED);
		task(group, "Done 2", TaskStatus.COMPLETED);
		task(group, "Cancelled", TaskStatus.CANCELLED);
		// Two assignments of one task (revoked, then reassigned): the task is still one task.
		assign(inProgress, memberB, "REVOKED");
		assign(inProgress, memberC, "ACCEPTED");
		// Completion evidence only for one of the two completed tasks.
		TaskAssignment doneAssignment = assign(done, memberB, "ACCEPTED");
		history(doneAssignment.getId(), 1, done, memberB, "TASK_COMPLETED", memberB.getId(), Instant.now());

		callAs(memberB, "/v1/groups/" + group.getId() + "/dashboard")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.totalTasks").value(5))
				.andExpect(jsonPath("$.data.todo").value(1))
				.andExpect(jsonPath("$.data.inProgress").value(1))
				.andExpect(jsonPath("$.data.completed").value(2))
				.andExpect(jsonPath("$.data.cancelled").value(1))
				.andExpect(jsonPath("$.data.completionDenominator").value(4))
				.andExpect(jsonPath("$.data.completionRate").value(0.5))
				.andExpect(jsonPath("$.data.workloads", hasSize(1)))
				.andExpect(jsonPath("$.data.workloads[0].assigneeUserId").value(memberC.getId()))
				.andExpect(jsonPath("$.data.workloads[0].acceptedAssignments").value(1))
				.andExpect(jsonPath("$.data.workloads[0].pendingAssignments").value(0))
				// done2 has no completion event and done has one: only the recorded one is attributed.
				.andExpect(jsonPath("$.data.completedBy", hasSize(1)))
				.andExpect(jsonPath("$.data.completedBy[0].userId").value(memberB.getId()))
				.andExpect(jsonPath("$.data.completedBy[0].completedTasks").value(1))
				.andExpect(jsonPath("$.data.completedUnattributed").value(1));
	}

	@Test
	void aReopenedAfterCompletionTaskIsNotAttributedAndZeroDenominatorHasNoRate() throws Exception {
		Long only = task(group, "Only", TaskStatus.CANCELLED);
		callAs(leader, "/v1/groups/" + group.getId() + "/dashboard")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.totalTasks").value(1))
				.andExpect(jsonPath("$.data.cancelled").value(1))
				.andExpect(jsonPath("$.data.completionDenominator").value(0))
				.andExpect(jsonPath("$.data.completionRate").value(nullValue()))
				.andExpect(jsonPath("$.data.completedBy", hasSize(0)));

		// COMPLETED again after a reopen without a newer completion event: the latest event is the reopen.
		jdbc.update("UPDATE tasks SET status = 'COMPLETED' WHERE id = ?", only);
		TaskAssignment a = assign(only, memberB, "ACCEPTED");
		history(a.getId(), 1, only, memberB, "TASK_COMPLETED", memberB.getId(), Instant.now().minusSeconds(60));
		history(a.getId(), 2, only, memberB, "TASK_REOPENED", leader.getId(), Instant.now().minusSeconds(30));
		callAs(leader, "/v1/groups/" + group.getId() + "/dashboard")
				.andExpect(jsonPath("$.data.completed").value(1))
				.andExpect(jsonPath("$.data.completedBy", hasSize(0)))
				.andExpect(jsonPath("$.data.completedUnattributed").value(1));
	}

	@Test
	void aFormerMemberIsNotCountedInWorkloadAndOnlyActiveMembersMayRead() throws Exception {
		Long t = task(group, "Held by former", TaskStatus.TODO);
		addMember(group, former, GroupRole.MEMBER);
		assign(t, former, "ACCEPTED");
		GroupMember membership = memberRepository.findByGroupIdAndUserId(group.getId(), former.getId()).orElseThrow();
		membership.deactivate(Instant.now());
		memberRepository.saveAndFlush(membership);

		callAs(leader, "/v1/groups/" + group.getId() + "/dashboard")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.workloads", hasSize(0)));
		callAs(former, "/v1/groups/" + group.getId() + "/dashboard").andExpect(status().isForbidden());
		callAs(outsider, "/v1/groups/" + group.getId() + "/dashboard").andExpect(status().isForbidden());
		callAs(leader, "/v1/groups/999999/dashboard").andExpect(status().isNotFound());
		callAnonymous(org.springframework.http.HttpMethod.GET, "/v1/groups/" + group.getId() + "/dashboard", null)
				.andExpect(status().isUnauthorized());
	}

	@Test
	void aFormerMembersCompletionIsAnAnonymousTotalAndTheirIdIsNeverReturned() throws Exception {
		addMember(group, former, GroupRole.MEMBER);
		Long done = task(group, "Done by former", TaskStatus.COMPLETED);
		Long doneByB = task(group, "Done by B", TaskStatus.COMPLETED);
		task(group, "Done, no evidence", TaskStatus.COMPLETED);
		TaskAssignment a = assign(done, former, "ACCEPTED");
		history(a.getId(), 1, done, former, "TASK_COMPLETED", former.getId(), Instant.now());
		TaskAssignment b = assign(doneByB, memberB, "ACCEPTED");
		history(b.getId(), 1, doneByB, memberB, "TASK_COMPLETED", memberB.getId(), Instant.now());
		GroupMember membership = memberRepository.findByGroupIdAndUserId(group.getId(), former.getId()).orElseThrow();
		membership.deactivate(Instant.now());
		memberRepository.saveAndFlush(membership);

		String body = callAs(memberB, "/v1/groups/" + group.getId() + "/dashboard")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.completed").value(3))
				.andExpect(jsonPath("$.data.completedBy", hasSize(1)))
				.andExpect(jsonPath("$.data.completedBy[0].userId").value(memberB.getId()))
				.andExpect(jsonPath("$.data.completedByFormerMembers").value(1))
				.andExpect(jsonPath("$.data.completedUnattributed").value(1))
				.andReturn().getResponse().getContentAsString();
		org.assertj.core.api.Assertions.assertThat(body)
				.doesNotContain("\"userId\":" + former.getId() + ",")
				.doesNotContain("\"userId\":" + former.getId() + "}")
				.doesNotContain("\"assigneeUserId\":" + former.getId());
		// The evidence stays in the Leader's history scope.
		callAs(leader, "/v1/groups/" + group.getId() + "/assignment-history")
				.andExpect(jsonPath("$.data.content[?(@.eventType=='TASK_COMPLETED' && @.actorUserId==" + former.getId()
						+ ")]", hasSize(1)));
	}

	// ------------------------------------------------------------------------------------------- history

	@Test
	void myHistoryIsOwnScopeStableOrderedAndKeepsLegacyUnknowns() throws Exception {
		Long t = task(group, "Report", TaskStatus.TODO);
		TaskAssignment mine = assign(t, memberB, "ACCEPTED");
		TaskAssignment theirs = assign(task(group, "Secret", TaskStatus.TODO), memberC, "ACCEPTED");
		Instant base = Instant.now().minusSeconds(600);
		history(mine.getId(), 1, t, memberB, "CREATED", leader.getId(), base);
		history(mine.getId(), 2, t, memberB, "ACCEPTED", memberB.getId(), base.plusSeconds(60));
		// Legacy BACKFILL row: no proven time, no actor, no snapshot.
		jdbc.update("INSERT INTO assignment_history (assignment_id, seq, task_id, group_id, assignee_user_id, "
				+ "event_type, source) VALUES (?, 3, ?, ?, ?, 'REVOKED', 'BACKFILL')", mine.getId(), t, group.getId(),
				memberB.getId());
		history(theirs.getId(), 1, theirs.getTaskId(), memberC, "CREATED", leader.getId(), base);

		callAs(memberB, "/v1/assignments/history?size=2")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.totalElements").value(3))
				.andExpect(jsonPath("$.data.content", hasSize(2)))
				.andExpect(jsonPath("$.data.content[0].eventType").value("ACCEPTED"))
				.andExpect(jsonPath("$.data.content[0].actorType").value("ASSIGNEE"))
				.andExpect(jsonPath("$.data.content[0].taskTitle").value("Report"))
				.andExpect(jsonPath("$.data.content[0].snapshotAvailable").value(true))
				.andExpect(jsonPath("$.data.content[0].canOpen").value(true))
				.andExpect(jsonPath("$.data.content[1].eventType").value("CREATED"))
				.andExpect(jsonPath("$.data.content[1].actorType").value("LEADER"))
				// never another user's id in the personal view
				.andExpect(jsonPath("$.data.content[1].actorUserId").value(nullValue()))
				.andExpect(jsonPath("$.data.content[1].assigneeUserId").value(nullValue()));
		callAs(memberB, "/v1/assignments/history?size=2&page=1")
				.andExpect(jsonPath("$.data.content", hasSize(1)))
				.andExpect(jsonPath("$.data.content[0].eventType").value("REVOKED"))
				.andExpect(jsonPath("$.data.content[0].occurredAt").value(nullValue()))
				.andExpect(jsonPath("$.data.content[0].actorType").value("UNKNOWN"))
				.andExpect(jsonPath("$.data.content[0].taskTitle").value(nullValue()))
				.andExpect(jsonPath("$.data.content[0].snapshotAvailable").value(false));
		// Another user sees only their own rows.
		callAs(memberC, "/v1/assignments/history")
				.andExpect(jsonPath("$.data.totalElements").value(1));
		callAs(outsider, "/v1/assignments/history")
				.andExpect(jsonPath("$.data.totalElements").value(0));
		// The literal route is not captured by GET /v1/assignments/{id}.
		callAs(memberB, "/v1/assignments/" + mine.getId()).andExpect(status().isForbidden());
		callAs(memberB, "/v1/assignments/history?size=0").andExpect(status().isBadRequest());
		callAs(memberB, "/v1/assignments/history?size=101").andExpect(status().isBadRequest());
	}

	@Test
	void aFormerMemberKeepsTheirOwnHistoryButCannotOpenTheTaskAndSeesNoLiveGroupData() throws Exception {
		Long t = task(group, "Left behind", TaskStatus.TODO);
		addMember(group, former, GroupRole.MEMBER);
		TaskAssignment a = assign(t, former, "REVOKED");
		history(a.getId(), 1, t, former, "CREATED", leader.getId(), Instant.now().minusSeconds(100));
		history(a.getId(), 2, t, former, "MEMBERSHIP_ENDED", former.getId(), Instant.now().minusSeconds(50));
		GroupMember membership = memberRepository.findByGroupIdAndUserId(group.getId(), former.getId()).orElseThrow();
		membership.deactivate(Instant.now());
		memberRepository.saveAndFlush(membership);

		callAs(former, "/v1/assignments/history")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content", hasSize(2)))
				.andExpect(jsonPath("$.data.content[0].eventType").value("MEMBERSHIP_ENDED"))
				.andExpect(jsonPath("$.data.content[0].canOpen").value(false))
				.andExpect(jsonPath("$.data.content[0].taskTitle").value("Left behind"));
		callAs(former, "/v1/groups/" + group.getId() + "/assignment-history").andExpect(status().isForbidden());
		callAs(former, "/v1/groups/" + group.getId() + "/tasks").andExpect(status().isForbidden());

		// A soft-deleted task cannot be opened either, even for a current member.
		jdbc.update("UPDATE tasks SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", t);
		callAs(former, "/v1/assignments/history").andExpect(jsonPath("$.data.content[0].canOpen").value(false));
	}

	@Test
	void groupHistoryIsForTheCurrentLeaderOnlyAndScopedToThatGroup() throws Exception {
		Long t = task(group, "In group", TaskStatus.TODO);
		TaskAssignment a = assign(t, memberB, "ACCEPTED");
		history(a.getId(), 1, t, memberB, "CREATED", leader.getId(), Instant.now().minusSeconds(10));
		Long foreign = taskIn(otherGroup, outsider, "Foreign", TaskStatus.TODO);
		TaskAssignment fa = assignmentRepository.saveAndFlush(new TaskAssignment(foreign, outsider.getId(),
				outsider.getId()));
		history(fa.getId(), 1, foreign, outsider, "CREATED", outsider.getId(), Instant.now().minusSeconds(10),
				otherGroup.getId());

		callAs(leader, "/v1/groups/" + group.getId() + "/assignment-history")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content", hasSize(1)))
				.andExpect(jsonPath("$.data.content[0].taskTitle").value("In group"))
				.andExpect(jsonPath("$.data.content[0].groupName").value("Team A"))
				.andExpect(jsonPath("$.data.content[0].actorUserId").value(leader.getId()))
				.andExpect(jsonPath("$.data.content[0].assigneeUserId").value(memberB.getId()))
				.andExpect(jsonPath("$.data.content[0].canOpen").value(true));
		callAs(memberB, "/v1/groups/" + group.getId() + "/assignment-history").andExpect(status().isForbidden());
		callAs(outsider, "/v1/groups/" + group.getId() + "/assignment-history").andExpect(status().isForbidden());
		// The Leader of another group cannot read this group, and this Leader cannot read theirs.
		callAs(leader, "/v1/groups/" + otherGroup.getId() + "/assignment-history").andExpect(status().isForbidden());
		callAs(leader, "/v1/groups/999999/assignment-history").andExpect(status().isNotFound());

		// A transferred Leader: the former Leader loses the group history at once (current role, not stored data).
		GroupMember oldLeader = memberRepository.findByGroupIdAndUserId(group.getId(), leader.getId()).orElseThrow();
		oldLeader.changeRole(GroupRole.MEMBER);
		memberRepository.saveAndFlush(oldLeader);
		callAs(leader, "/v1/groups/" + group.getId() + "/assignment-history").andExpect(status().isForbidden());
	}

	// ----------------------------------------------------------------------------------------- helpers

	private Long task(TeamGroup g, String title, TaskStatus status) {
		return taskIn(g, leader, title, status);
	}

	private Long taskIn(TeamGroup g, User owner, String title, TaskStatus status) {
		TaskEntity t = new TaskEntity();
		t.setOwnerUserId(owner.getId());
		t.setGroupId(g.getId());
		t.setTitle(title);
		t.setDescription("");
		t.setDeadline(Instant.now().plus(3, ChronoUnit.DAYS));
		t.setPriority(TaskPriority.HIGH);
		t.setCategory(TaskCategory.STUDY);
		t.setEstimatedDurationMinutes(45);
		t.setStatus(status);
		return taskRepository.saveAndFlush(t).getId();
	}

	/** Inserts the row in the given status, created after the membership so the admission is eligible. */
	private TaskAssignment assign(Long taskId, User assignee, String statusName) {
		TaskAssignment a = assignmentRepository.saveAndFlush(new TaskAssignment(taskId, assignee.getId(),
				leader.getId()));
		jdbc.update("UPDATE task_assignments SET status = ? WHERE id = ?", statusName, a.getId());
		return assignmentRepository.findById(a.getId()).orElseThrow();
	}

	private void history(Long assignmentId, int seq, Long taskId, User assignee, String event, Long actor,
			Instant at) {
		history(assignmentId, seq, taskId, assignee, event, actor, at, group.getId());
	}

	private void history(Long assignmentId, int seq, Long taskId, User assignee, String event, Long actor,
			Instant at, Long groupId) {
		TeamGroup g = groupRepository.findById(groupId).orElseThrow();
		String title = taskRepository.findById(taskId).map(TaskEntity::getTitle).orElse(null);
		historyRepository.saveAndFlush(new AssignmentHistory(assignmentId, seq, taskId, groupId, assignee.getId(),
				event, at).actor(actor).snapshot(title, g.getGroupName()));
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
