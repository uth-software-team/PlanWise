package group16.webapp.modules.assignment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.modules.task.api.SchedulableTask;
import group16.webapp.modules.task.api.TaskApi;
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
 * AS-01/AS-02 through the real API (H2, real JWTs). Rows commit like in production and are removed after each test.
 * Leader rights are checked per request (D16); AS-T1 covers a leadership transfer. The V8 partial unique index is
 * not on H2: its behaviour is covered by the {@code @Tag("pg")} tests (AS-PG).
 */
class AssignmentControllerTests extends AuthenticatedMvcTest {

	private static final String CALLER_EMAIL = "caller@example.com";
	/** Accept now needs the task version the assignee viewed (WP-5); a new task is at version 0. */
	private static final String ACCEPT_V0 = "{\"taskVersion\":0}";

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private JwtService jwtService;

	@Autowired
	private TeamGroupRepository groupRepository;

	@Autowired
	private GroupMemberRepository memberRepository;

	@Autowired
	private JdbcTemplate jdbc;

	@Autowired
	private AssignmentApi assignmentApi;

	@Autowired
	private TaskApi taskApi;

	private final List<Long> extraUserIds = new ArrayList<>();

	/** Caller (A) leads the group; B and C are ACTIVE members. */
	private User leader;
	private User memberB;
	private User memberC;
	private TeamGroup group;

	@BeforeEach
	void seed() {
		leader = userRepository.findByEmail(CALLER_EMAIL).orElseThrow();
		memberB = newUser("b@example.com");
		memberC = newUser("c@example.com");
		group = groupRepository.save(new TeamGroup(leader.getId(), "Team A", ""));
		addMember(group, leader, GroupRole.LEADER);
		addMember(group, memberB, GroupRole.MEMBER);
		addMember(group, memberC, GroupRole.MEMBER);
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM notifications");
		jdbc.update("DELETE FROM task_assignments");
		jdbc.update("DELETE FROM tasks");
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		extraUserIds.clear();
	}

	// ---------- POST /v1/assignments (AS-01) ----------

	/** Audit TGE-10: a new group task's estimate is at most 1440; nothing is created. */
	@Test
	void newTaskEstimateOver1440Is400() throws Exception {
		callAuthenticated(HttpMethod.POST, "/v1/assignments",
				newTaskBody(group.getId(), memberC.getId()).replace("\"estimatedDurationMinutes\":90",
						"\"estimatedDurationMinutes\":1441"))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tasks", Long.class)).isZero();
	}

	@Test
	void leaderCreatesGroupTaskAndPendingAssignment() throws Exception {
		callAuthenticated(HttpMethod.POST, "/v1/assignments", newTaskBody(group.getId(), memberC.getId()))
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.success").value(true))
				.andExpect(jsonPath("$.data.id").isNumber())
				.andExpect(jsonPath("$.data.assignmentStatus").value("PENDING"))
				.andExpect(jsonPath("$.data.assigneeUserId").value(memberC.getId()))
				.andExpect(jsonPath("$.data.assignedByUserId").value(leader.getId()))
				.andExpect(jsonPath("$.data.declineReason").value(nullValue()))
				.andExpect(jsonPath("$.data.respondedAt").value(nullValue()))
				.andExpect(jsonPath("$.data.createdAt").isNotEmpty())
				.andExpect(jsonPath("$.data.task.title").value("Write report"))
				.andExpect(jsonPath("$.data.task.priority").value("HIGH"))
				.andExpect(jsonPath("$.data.task.taskStatus").value("TODO"))
				.andExpect(jsonPath("$.data.task.deadline").value("2026-11-30T11:00:00Z"));

		assertThat(jdbc.queryForList("SELECT group_id FROM tasks", Long.class)).containsExactly(group.getId());
		assertThat(jdbc.queryForList("SELECT owner_user_id FROM tasks", Long.class)).containsExactly(leader.getId());
	}

	@Test
	void createNotifiesOnlyTheAssigneeOnceAndOthersCannotSeeIt() throws Exception {
		String response = callAuthenticated(HttpMethod.POST, "/v1/assignments",
				newTaskBody(group.getId(), memberB.getId()))
				.andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
		long assignmentId = ((Number) JsonPath.read(response, "$.data.id")).longValue();

		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM notifications", Long.class)).isEqualTo(1L);
		assertThat(jdbc.queryForObject("SELECT user_id FROM notifications", Long.class)).isEqualTo(memberB.getId());
		assertThat(jdbc.queryForObject("SELECT type FROM notifications", String.class)).isEqualTo("TASK_ASSIGNED");
		assertThat(jdbc.queryForObject("SELECT reference_type FROM notifications", String.class))
				.isEqualTo("TASK_ASSIGNMENT");
		assertThat(jdbc.queryForObject("SELECT reference_id FROM notifications", Long.class)).isEqualTo(assignmentId);

		callAs(memberB, HttpMethod.GET, "/v1/notifications", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content", hasSize(1)))
				.andExpect(jsonPath("$.data.content[0].type").value("TASK_ASSIGNED"))
				.andExpect(jsonPath("$.data.content[0].referenceId").value(assignmentId))
				.andExpect(jsonPath("$.data.content[0].isRead").value(false));
		callAs(memberB, HttpMethod.GET, "/v1/notifications/unread-count", null)
				.andExpect(jsonPath("$.data.count").value(1));
		callAs(leader, HttpMethod.GET, "/v1/notifications", null)
				.andExpect(jsonPath("$.data.content", hasSize(0)));
		callAs(memberC, HttpMethod.GET, "/v1/notifications", null)
				.andExpect(jsonPath("$.data.content", hasSize(0)));
	}

	@Test
	void rejectedCreateLeavesNoNotification() throws Exception {
		callAs(memberB, HttpMethod.POST, "/v1/assignments", newTaskBody(group.getId(), memberC.getId()))
				.andExpect(status().isForbidden());
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM notifications", Long.class)).isZero();
	}

	@Test
	void leaderMayAssignATaskToThemself() throws Exception {
		callAuthenticated(HttpMethod.POST, "/v1/assignments", newTaskBody(group.getId(), leader.getId()))
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.assigneeUserId").value(leader.getId()));
	}

	@Test
	void nonLeaderCannotCreateAndNoTaskIsCreated() throws Exception {
		callAs(memberB, HttpMethod.POST, "/v1/assignments", newTaskBody(group.getId(), memberC.getId()))
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("FORBIDDEN"));
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tasks", Long.class)).isZero();
	}

	@Test
	void unknownGroupIs404() throws Exception {
		callAuthenticated(HttpMethod.POST, "/v1/assignments", newTaskBody(group.getId() + 1000, memberC.getId()))
				.andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
	}

	@Test
	void assigneeMustBeAnActiveMemberWithAnActiveAccount() throws Exception {
		User outsider = newUser("outsider@example.com");
		User leftMember = newUser("left@example.com");
		GroupMember left = addMember(group, leftMember, GroupRole.MEMBER);
		jdbc.update("UPDATE group_members SET status = 'INACTIVE', left_at = ? WHERE id = ?",
				java.sql.Timestamp.from(left.getJoinedAt().plusSeconds(1)), left.getId());
		memberB.deactivate();
		userRepository.save(memberB);

		for (Long assignee : List.of(outsider.getId(), leftMember.getId(), memberB.getId(), -1L)) {
			callAuthenticated(HttpMethod.POST, "/v1/assignments", newTaskBody(group.getId(), assignee))
					.andExpect(status().isBadRequest())
					.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		}
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tasks", Long.class)).isZero();
	}

	@Test
	void reassignmentNeedsNoActiveAssignment() throws Exception {
		long first = createAssignment(memberC);
		long taskId = taskIdOf(first);

		// PENDING -> 409
		callAuthenticated(HttpMethod.POST, "/v1/assignments", reassignBody(taskId, memberB.getId()))
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("ASSIGNMENT_ALREADY_ACTIVE"));

		// ACCEPTED -> 409
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + first + "/accept", ACCEPT_V0).andExpect(status().isOk());
		callAuthenticated(HttpMethod.POST, "/v1/assignments", reassignBody(taskId, memberB.getId()))
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("ASSIGNMENT_ALREADY_ACTIVE"));

		// REVOKED -> a new assignment of the same task is allowed
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + first + "/revoke", "{\"reason\":\"Leader revoked for the test\"}").andExpect(status().isOk());
		callAuthenticated(HttpMethod.POST, "/v1/assignments", reassignBody(taskId, memberB.getId()))
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.task.taskId").value(taskId))
				.andExpect(jsonPath("$.data.assigneeUserId").value(memberB.getId()))
				.andExpect(jsonPath("$.data.assignmentStatus").value("PENDING"));

		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tasks", Long.class)).isEqualTo(1L);
	}

	@Test
	void reassignmentAfterDeclineIsAllowed() throws Exception {
		long first = createAssignment(memberC);
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + first + "/decline", "{\"reason\":\"Busy\"}")
				.andExpect(status().isOk());

		callAuthenticated(HttpMethod.POST, "/v1/assignments", reassignBody(taskIdOf(first), memberB.getId()))
				.andExpect(status().isCreated());
	}

	@Test
	void reassigningPersonalOrMissingTaskIsTheSame404() throws Exception {
		String personal = callAuthenticated(HttpMethod.POST, "/v1/tasks", "{\"title\":\"Mine\",\"priority\":\"LOW\","
				+ "\"category\":\"PERSONAL\",\"estimatedDurationMinutes\":30}")
				.andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
		long personalId = ((Number) JsonPath.read(personal, "$.data.id")).longValue();

		for (long taskId : new long[] {personalId, personalId + 1000}) {
			callAuthenticated(HttpMethod.POST, "/v1/assignments", reassignBody(taskId, memberC.getId()))
					.andExpect(status().isNotFound())
					.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		}
	}

	// ---------- GET /v1/assignments ----------

	@Test
	void inboxListsOnlyTheCallersAssignmentsWithStatusFilter() throws Exception {
		long toC = createAssignment(memberC);
		long toB = createAssignment(memberB);
		long toC2 = createAssignment(memberC);
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + toC + "/accept", ACCEPT_V0).andExpect(status().isOk());

		callAs(memberC, HttpMethod.GET, "/v1/assignments", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data[*].id").value(contains((int) toC2, (int) toC)));
		callAs(memberC, HttpMethod.GET, "/v1/assignments?status=ACCEPTED", null)
				.andExpect(jsonPath("$.data[*].id").value(contains((int) toC)));
		callAs(memberB, HttpMethod.GET, "/v1/assignments", null)
				.andExpect(jsonPath("$.data[*].id").value(contains((int) toB)));
		callAuthenticated(HttpMethod.GET, "/v1/assignments", null)
				.andExpect(jsonPath("$.data", hasSize(0)));
	}

	@Test
	void groupListNeedsTheLeader() throws Exception {
		long toC = createAssignment(memberC);
		long toB = createAssignment(memberB);

		callAuthenticated(HttpMethod.GET, "/v1/assignments?groupId=" + group.getId(), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data[*].id").value(contains((int) toB, (int) toC)));
		callAuthenticated(HttpMethod.GET, "/v1/assignments?groupId=" + group.getId() + "&status=REVOKED", null)
				.andExpect(jsonPath("$.data", hasSize(0)));
		callAs(memberB, HttpMethod.GET, "/v1/assignments?groupId=" + group.getId(), null)
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("FORBIDDEN"));
		callAuthenticated(HttpMethod.GET, "/v1/assignments?groupId=" + (group.getId() + 1000), null)
				.andExpect(status().isNotFound());
	}

	// ---------- accept / decline (AS-02, BR-05) ----------

	@Test
	void assigneeAcceptsOnceAndOthersCannot() throws Exception {
		long id = createAssignment(memberC);

		callAs(memberB, HttpMethod.POST, "/v1/assignments/" + id + "/accept", ACCEPT_V0)
				.andExpect(status().isForbidden());
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + id + "/accept", ACCEPT_V0)
				.andExpect(status().isForbidden());
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + id + "/accept", ACCEPT_V0)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.assignmentStatus").value("ACCEPTED"))
				.andExpect(jsonPath("$.data.respondedAt").isNotEmpty());
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + id + "/accept", ACCEPT_V0)
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + id + "/decline", "{\"reason\":\"Late\"}")
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + (id + 1000) + "/accept", ACCEPT_V0)
				.andExpect(status().isNotFound());
	}

	@Test
	void assigneeDeclinesWithAStrippedReason() throws Exception {
		long id = createAssignment(memberC);

		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + id + "/decline", "{\"reason\":\"  Busy this week \"}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.assignmentStatus").value("DECLINED"))
				.andExpect(jsonPath("$.data.declineReason").value("Busy this week"))
				.andExpect(jsonPath("$.data.respondedAt").isNotEmpty());
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + id + "/accept", ACCEPT_V0)
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
	}

	// ---------- revoke ----------

	@Test
	void leaderRevokesPendingAndAcceptedAssignmentsKeepingRespondedAt() throws Exception {
		long pending = createAssignment(memberC);
		long accepted = createAssignment(memberB);
		String acceptedAt = JsonPath.read(callAs(memberB, HttpMethod.POST, "/v1/assignments/" + accepted + "/accept",
				ACCEPT_V0).andReturn().getResponse().getContentAsString(), "$.data.respondedAt");

		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + pending + "/revoke", "{\"reason\":\"Leader revoked for the test\"}")
				.andExpect(status().isForbidden());
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + pending + "/revoke", "{\"reason\":\"Leader revoked for the test\"}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.assignmentStatus").value("REVOKED"))
				.andExpect(jsonPath("$.data.respondedAt").value(nullValue()));
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + accepted + "/revoke", "{\"reason\":\"Leader revoked for the test\"}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.assignmentStatus").value("REVOKED"))
				.andExpect(jsonPath("$.data.respondedAt").value(acceptedAt));
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + pending + "/revoke", "{\"reason\":\"Leader revoked for the test\"}")
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + (pending + 1000) + "/revoke", "{\"reason\":\"Leader revoked for the test\"}")
				.andExpect(status().isNotFound());
	}

	/** AS-T1 (D16): rights follow the current LEADER, not assigned_by_user_id. */
	@Test
	void afterLeadershipTransferTheNewLeaderManagesOldAssignments() throws Exception {
		long id = createAssignment(memberC);
		callAuthenticated(HttpMethod.POST, "/v1/groups/" + group.getId() + "/transfer-leadership",
				"{\"newLeaderUserId\":" + memberB.getId() + "}")
				.andExpect(status().isOk());

		callAuthenticated(HttpMethod.GET, "/v1/assignments?groupId=" + group.getId(), null)
				.andExpect(status().isForbidden());
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + id + "/revoke", "{\"reason\":\"Leader revoked for the test\"}")
				.andExpect(status().isForbidden());
		callAs(memberB, HttpMethod.GET, "/v1/assignments?groupId=" + group.getId(), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data[*].id").value(contains((int) id)))
				.andExpect(jsonPath("$.data[0].assignedByUserId").value(leader.getId()));
		callAs(memberB, HttpMethod.POST, "/v1/assignments/" + id + "/revoke", "{\"reason\":\"Leader revoked for the test\"}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.assignmentStatus").value("REVOKED"));
	}

	// ---------- GET /v1/assignments/{id}: destination of a TASK_ASSIGNMENT notification (WP-4) ----------

	@Test
	void destinationIsReadableOnlyByTheCurrentLeaderAndHoldsOnlyGroupAndTask() throws Exception {
		long id = createAssignment(memberC);
		long taskId = taskIdOf(id);

		callAuthenticated(HttpMethod.GET, "/v1/assignments/" + id, null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.groupId").value(group.getId()))
				.andExpect(jsonPath("$.data.taskId").value(taskId))
				.andExpect(jsonPath("$.data.length()").value(2));
		// Missing assignment: 404 (checked before the right).
		callAuthenticated(HttpMethod.GET, "/v1/assignments/" + (id + 1000), null).andExpect(status().isNotFound());
		// The assignee, a member and an outsider are denied: 403, nothing about the assignment is returned.
		callAs(memberC, HttpMethod.GET, "/v1/assignments/" + id, null)
				.andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
		callAs(memberB, HttpMethod.GET, "/v1/assignments/" + id, null).andExpect(status().isForbidden());
		User outsider = newUser("outsider@example.com");
		callAs(outsider, HttpMethod.GET, "/v1/assignments/" + id, null).andExpect(status().isForbidden());
		callAnonymous(HttpMethod.GET, "/v1/assignments/" + id, null).andExpect(status().isUnauthorized());
	}

	@Test
	void afterATransferTheFormerLeaderIsDeniedAndTheNewLeaderIsServed() throws Exception {
		long id = createAssignment(memberC);
		callAuthenticated(HttpMethod.POST, "/v1/groups/" + group.getId() + "/transfer-leadership",
				"{\"newLeaderUserId\":" + memberB.getId() + "}")
				.andExpect(status().isOk());

		callAuthenticated(HttpMethod.GET, "/v1/assignments/" + id, null).andExpect(status().isForbidden());
		callAs(memberB, HttpMethod.GET, "/v1/assignments/" + id, null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.groupId").value(group.getId()))
				.andExpect(jsonPath("$.data.taskId").value(taskIdOf(id)));
	}

	// ---------- PATCH /v1/assignments/{id}/task-status (AS-03, D17) ----------

	@Test
	void assigneeChangesTheTaskStatusAndTheAssignmentStaysAccepted() throws Exception {
		long id = acceptedAssignment(memberC);
		callAs(memberC, HttpMethod.GET, "/v1/assignments?status=ACCEPTED", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data[0].task.taskVersion").value(0));

		callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("IN_PROGRESS", 0))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(id))
				.andExpect(jsonPath("$.data.assignmentStatus").value("ACCEPTED"))
				.andExpect(jsonPath("$.data.task.taskStatus").value("IN_PROGRESS"))
				.andExpect(jsonPath("$.data.task.taskVersion").value(1))
				.andExpect(jsonPath("$.data.task.title").value("Write report"));

		assertThat(jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, taskIdOf(id)))
				.isEqualTo("IN_PROGRESS");
		assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, id))
				.isEqualTo("ACCEPTED");
	}

	@Test
	void assigneeCompletesButOnlyTheLeaderReopens() throws Exception {
		long id = acceptedAssignment(memberC);
		callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("COMPLETED", 0))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.task.taskStatus").value("COMPLETED"));
		// WP-4 (changes D17): the assignee cannot move a COMPLETED task, and a repeated completion is a conflict.
		callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("TODO", 1))
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
		callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("COMPLETED", 1))
				.andExpect(status().isConflict());
		// Only the current LEADER reopens, with a nonblank reason and the task version.
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + id + "/reopen", "{\"reason\":\"Redo\",\"version\":1}")
				.andExpect(status().isForbidden());
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + id + "/reopen", "{\"reason\":\"  \",\"version\":1}")
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + id + "/reopen", "{\"reason\":\"Redo\",\"version\":0}")
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("STALE_VERSION"));
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + id + "/reopen", "{\"reason\":\"Redo\",\"version\":1}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.task.taskStatus").value("TODO"))
				.andExpect(jsonPath("$.data.task.taskVersion").value(2))
				.andExpect(jsonPath("$.data.assignmentStatus").value("ACCEPTED"));
		// A retry of the same reopen neither re-opens nor duplicates anything.
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + id + "/reopen", "{\"reason\":\"Redo\",\"version\":1}")
				.andExpect(status().isConflict());
		assertThat(jdbc.queryForObject(
				"SELECT COUNT(*) FROM assignment_history WHERE assignment_id = ? AND event_type = 'TASK_REOPENED'",
				Integer.class, id)).isEqualTo(1);
	}

	@Test
	void invalidTaskStatusBodiesAre400AndChangeNothing() throws Exception {
		long id = acceptedAssignment(memberC);
		callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("CANCELLED", 0))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data.status").isNotEmpty());
		for (String body : List.of("{\"version\":0}", "{\"status\":\"IN_PROGRESS\"}",
				"{\"status\":\"DONE\",\"version\":0}", "{\"status\":\"IN_PROGRESS\",\"version\":-1}")) {
			callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), body)
					.andExpect(status().isBadRequest())
					.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		}
		assertTaskUnchanged(id);
	}

	@Test
	void taskStatusNeedsAnAuthenticatedActiveCaller() throws Exception {
		long id = acceptedAssignment(memberC);
		mockMvc.perform(request(HttpMethod.PATCH, taskStatusUri(id))
						.contentType(MediaType.APPLICATION_JSON).content(taskStatusBody("IN_PROGRESS", 0)))
				.andExpect(status().isUnauthorized());
		String token = jwtService.issue(memberC).value();
		memberC.deactivate();
		userRepository.save(memberC);
		mockMvc.perform(request(HttpMethod.PATCH, taskStatusUri(id))
						.header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
						.contentType(MediaType.APPLICATION_JSON).content(taskStatusBody("IN_PROGRESS", 0)))
				.andExpect(status().isUnauthorized());
		assertTaskUnchanged(id);
	}

	@Test
	void onlyTheAssigneeMayChangeTheTaskStatus() throws Exception {
		long id = acceptedAssignment(memberC);
		// The LEADER (group task owner) and another member get 403: D15 is unchanged, AS-03 is assignee only.
		callAuthenticated(HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("IN_PROGRESS", 0))
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("FORBIDDEN"));
		callAs(memberB, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("IN_PROGRESS", 0))
				.andExpect(status().isForbidden());
		callAs(memberC, HttpMethod.PATCH, taskStatusUri(id + 1000), taskStatusBody("IN_PROGRESS", 0))
				.andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		assertTaskUnchanged(id);
	}

	@Test
	void onlyAnAcceptedAssignmentAllowsATaskStatusChange() throws Exception {
		long pending = createAssignment(memberC);
		long declined = createAssignment(memberC);
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + declined + "/decline", "{\"reason\":\"No\"}")
				.andExpect(status().isOk());
		long revoked = acceptedAssignment(memberC);
		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + revoked + "/revoke", "{\"reason\":\"Leader revoked for the test\"}").andExpect(status().isOk());

		for (long id : List.of(pending, declined, revoked)) {
			callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("IN_PROGRESS", 0))
					.andExpect(status().isConflict())
					.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
			assertTaskUnchanged(id);
		}
	}

	@Test
	void formerMemberCannotChangeTheTaskStatus() throws Exception {
		long id = acceptedAssignment(memberC);
		callAuthenticated(HttpMethod.DELETE, "/v1/groups/" + group.getId() + "/members/" + memberC.getId(), null)
				.andExpect(status().is2xxSuccessful());

		callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("COMPLETED", 0))
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("FORBIDDEN"));
		assertTaskUnchanged(id);
	}

	@Test
	void staleTaskVersionIs409() throws Exception {
		long id = acceptedAssignment(memberC);
		callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("IN_PROGRESS", 0))
				.andExpect(status().isOk());
		callAs(memberC, HttpMethod.PATCH, taskStatusUri(id), taskStatusBody("COMPLETED", 0))
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("STALE_VERSION"));
		assertThat(jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, taskIdOf(id)))
				.isEqualTo("IN_PROGRESS");
	}

	@Test
	void cancelledTaskIs409AndDeletedTaskIs404() throws Exception {
		long cancelled = acceptedAssignment(memberC);
		jdbc.update("UPDATE tasks SET status = 'CANCELLED' WHERE id = ?", taskIdOf(cancelled));
		callAs(memberC, HttpMethod.PATCH, taskStatusUri(cancelled), taskStatusBody("TODO", 0))
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
		assertThat(jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, taskIdOf(cancelled)))
				.isEqualTo("CANCELLED");

		long deleted = acceptedAssignment(memberC);
		jdbc.update("UPDATE tasks SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", taskIdOf(deleted));
		callAs(memberC, HttpMethod.PATCH, taskStatusUri(deleted), taskStatusBody("IN_PROGRESS", 0))
				.andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
	}

	/** D15 unchanged: the personal endpoint still gives 404 for a group task, even to its owner and its assignee. */
	@Test
	void personalStatusEndpointStillRejectsGroupTasks() throws Exception {
		long id = acceptedAssignment(memberC);
		String body = "{\"status\":\"IN_PROGRESS\",\"version\":0}";
		callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + taskIdOf(id) + "/status", body)
				.andExpect(status().isNotFound());
		callAs(memberC, HttpMethod.PATCH, "/v1/tasks/" + taskIdOf(id) + "/status", body)
				.andExpect(status().isNotFound());
		assertTaskUnchanged(id);
	}

	// ---------- BE-A1 (D18): group work only while an ACTIVE member ----------

	@Test
	void leavingEndsTheAssignmentsAndRejoiningNeedsAFreshOne() throws Exception {
		long accepted = acceptedAssignment(memberC);
		long pending = createAssignment(memberC);
		long acceptedTask = taskIdOf(accepted);
		callAuthenticated(HttpMethod.DELETE, "/v1/groups/" + group.getId() + "/members/" + memberC.getId(), null)
				.andExpect(status().is2xxSuccessful());

		// Schedule generate and HC-08 at confirm read the accepted ids through AssignmentApi.
		assertThat(assignmentApi.acceptedTaskIds(memberC.getId())).isEmpty();
		assertThat(taskApi.schedulableTasks(memberC.getId(), assignmentApi.acceptedTaskIds(memberC.getId())))
				.extracting(SchedulableTask::taskId)
				.doesNotContain(acceptedTask);
		// WP-4 (changes D18): the assignments end with the reason MEMBERSHIP_ENDED; the LEADER's list shows both.
		callAuthenticated(HttpMethod.GET, "/v1/assignments?groupId=" + group.getId(), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data", hasSize(2)))
				.andExpect(jsonPath("$.data[*].assignmentStatus").value(contains("REVOKED", "REVOKED")))
				.andExpect(jsonPath("$.data[*].endedReasonCode").value(contains("MEMBERSHIP_ENDED", "MEMBERSHIP_ENDED")));
		// The inbox hides the left group's assignments.
		callAs(memberC, HttpMethod.GET, "/v1/assignments", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data", hasSize(0)));
		// A former member can no longer answer (membership is checked before the assignment status).
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + pending + "/accept", ACCEPT_V0)
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("FORBIDDEN"));
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + pending + "/decline", "{\"reason\":\"No\"}")
				.andExpect(status().isForbidden());
		callAs(memberC, HttpMethod.PATCH, "/v1/assignments/" + pending + "/task-status",
				"{\"status\":\"IN_PROGRESS\",\"version\":0}")
				.andExpect(status().isForbidden());
		assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, pending))
				.isEqualTo("REVOKED");
		assertThat(jdbc.queryForObject("SELECT ended_reason_code FROM task_assignments WHERE id = ?",
				String.class, accepted)).isEqualTo("MEMBERSHIP_ENDED");
		assertThat(jdbc.queryForObject(
				"SELECT COUNT(*) FROM assignment_history WHERE assignment_id = ? AND event_type = 'MEMBERSHIP_ENDED'",
				Integer.class, accepted)).isEqualTo(1);

		// Rejoining does not revive the old assignment: a new one is needed.
		String invited = callAuthenticated(HttpMethod.POST, "/v1/groups/" + group.getId() + "/invitations",
				"{\"email\":\"" + memberC.getEmail() + "\"}")
				.andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
		callAs(memberC, HttpMethod.POST,
				"/v1/group-invitations/" + ((Number) JsonPath.read(invited, "$.data.id")).longValue() + "/accept", null)
				.andExpect(status().isOk());
		assertThat(assignmentApi.acceptedTaskIds(memberC.getId())).isEmpty();
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + pending + "/accept", ACCEPT_V0)
				.andExpect(status().isConflict());
		callAuthenticated(HttpMethod.POST, "/v1/assignments",
				"{\"assigneeUserId\":" + memberC.getId() + ",\"taskId\":" + acceptedTask + "}")
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.assignmentStatus").value("PENDING"))
				.andExpect(jsonPath("$.data.task.taskId").value(acceptedTask));
	}

	@Test
	void onlyTheLeftGroupIsIgnored() throws Exception {
		TeamGroup other = groupRepository.save(new TeamGroup(leader.getId(), "Team B", ""));
		addMember(other, leader, GroupRole.LEADER);
		addMember(other, memberC, GroupRole.MEMBER);
		long inFirst = acceptedAssignment(memberC);
		String body = callAuthenticated(HttpMethod.POST, "/v1/assignments", newTaskBody(other.getId(), memberC.getId()))
				.andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
		long inOther = ((Number) JsonPath.read(body, "$.data.id")).longValue();
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + inOther + "/accept", ACCEPT_V0).andExpect(status().isOk());

		callAuthenticated(HttpMethod.DELETE, "/v1/groups/" + group.getId() + "/members/" + memberC.getId(), null)
				.andExpect(status().is2xxSuccessful());

		assertThat(assignmentApi.acceptedTaskIds(memberC.getId())).containsExactly(taskIdOf(inOther));
		callAs(memberC, HttpMethod.GET, "/v1/assignments", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data[*].id").value(contains((int) inOther)));
		// WP-4: only the left group's row is ended (MEMBERSHIP_ENDED) and its LEADER still sees it; the other
		// group's assignment is untouched.
		assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, inFirst))
				.isEqualTo("REVOKED");
		assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, inOther))
				.isEqualTo("ACCEPTED");
		callAuthenticated(HttpMethod.GET, "/v1/assignments?groupId=" + group.getId(), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data[*].id").value(contains((int) inFirst)));
	}

	// ---------- AssignmentApi (HC-08, used by schedule generate/confirm) ----------

	@Test
	void acceptedTaskIdsFeedTheSchedulableTasksOfTheAssignee() throws Exception {
		long accepted = createAssignment(memberC);
		long pending = createAssignment(memberC);
		long declined = createAssignment(memberC);
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + accepted + "/accept", ACCEPT_V0).andExpect(status().isOk());
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + declined + "/decline", "{\"reason\":\"No\"}")
				.andExpect(status().isOk());

		assertThat(assignmentApi.acceptedTaskIds(memberC.getId())).containsExactly(taskIdOf(accepted));
		assertThat(assignmentApi.acceptedTaskIds(memberB.getId())).isEmpty();
		assertThat(taskApi.schedulableTasks(memberC.getId(), assignmentApi.acceptedTaskIds(memberC.getId())))
				.extracting(SchedulableTask::taskId)
				.containsExactly(taskIdOf(accepted))
				.doesNotContain(taskIdOf(pending), taskIdOf(declined));

		callAuthenticated(HttpMethod.POST, "/v1/assignments/" + accepted + "/revoke", "{\"reason\":\"Leader revoked for the test\"}").andExpect(status().isOk());
		assertThat(assignmentApi.acceptedTaskIds(memberC.getId())).isEmpty();
	}

	// ---------- helpers ----------

	// ---------- WP-5: task.groupId in the assignee lists ----------

	private String inboxItem(User user, String query, long assignmentId, String path) throws Exception {
		String body = callAs(user, HttpMethod.GET, "/v1/assignments" + query, null)
				.andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
		List<Object> found = JsonPath.read(body, "$.data[?(@.id == " + assignmentId + ")]" + path);
		assertThat(found).hasSize(1);
		return String.valueOf(found.get(0));
	}

	@Test
	void theInboxCarriesTheTasksActualGroupIdForPendingAndAcceptedAndItOpensTheGroupTaskDetail() throws Exception {
		// A second group: the group id is the task's own, not the first group the caller belongs to.
		TeamGroup second = groupRepository.save(new TeamGroup(leader.getId(), "Team B", ""));
		addMember(second, leader, GroupRole.LEADER);
		addMember(second, memberC, GroupRole.MEMBER);
		long inFirst = createAssignment(memberC);
		String createdInSecond = callAuthenticated(HttpMethod.POST, "/v1/assignments",
				newTaskBody(second.getId(), memberC.getId()))
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.task.groupId").value(second.getId()))
				.andReturn().getResponse().getContentAsString();
		long inSecond = ((Number) JsonPath.read(createdInSecond, "$.data.id")).longValue();

		// PENDING: the assignee can use the id to open the authorized Group Task detail.
		assertThat(inboxItem(memberC, "", inFirst, ".task.groupId")).isEqualTo(String.valueOf(group.getId()));
		assertThat(inboxItem(memberC, "", inSecond, ".task.groupId")).isEqualTo(String.valueOf(second.getId()));
		long pendingTask = taskIdOf(inFirst);
		callAs(memberC, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks/" + pendingTask, null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(pendingTask))
				.andExpect(jsonPath("$.data.assignee.assignmentStatus").value("PENDING"))
				.andExpect(jsonPath("$.data.taskVersion").value(0))
				.andExpect(jsonPath("$.data.reassign").value(nullValue()));

		// ACCEPTED: the same id, through the status filter.
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + inFirst + "/accept", ACCEPT_V0).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.task.groupId").value(group.getId()));
		assertThat(inboxItem(memberC, "?status=ACCEPTED", inFirst, ".task.groupId"))
				.isEqualTo(String.valueOf(group.getId()));
		callAs(memberC, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks/" + pendingTask, null)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data.assignee.assignmentStatus").value("ACCEPTED"));

		// The Leader's group list carries it too, and the detail of the other group's task is not the same URL.
		assertThat(inboxItem(leader, "?groupId=" + group.getId(), inFirst, ".task.groupId"))
				.isEqualTo(String.valueOf(group.getId()));
		callAs(memberC, HttpMethod.GET, "/v1/groups/" + second.getId() + "/tasks/" + pendingTask, null)
				.andExpect(status().isNotFound());
		jdbc.update("DELETE FROM task_assignments WHERE id = ?", inSecond);
		jdbc.update("DELETE FROM tasks WHERE group_id = ?", second.getId());
		memberRepository.deleteAll(memberRepository.findAll().stream()
				.filter(m -> m.getGroupId().equals(second.getId())).toList());
		groupRepository.delete(second);
	}

	@Test
	void theAssigneeLosesTheListAndTheDetailWhenTheMembershipEnds() throws Exception {
		long pending = createAssignment(memberC);
		long accepted = acceptedAssignment(memberB);
		long pendingTask = taskIdOf(pending);
		long acceptedTask = taskIdOf(accepted);

		jdbc.update("UPDATE group_members SET status = 'INACTIVE', left_at = CURRENT_TIMESTAMP WHERE user_id IN (?, ?)",
				memberC.getId(), memberB.getId());

		callAs(memberC, HttpMethod.GET, "/v1/assignments", null)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data", hasSize(0)));
		callAs(memberB, HttpMethod.GET, "/v1/assignments?status=ACCEPTED", null)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data", hasSize(0)));
		callAs(memberC, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks/" + pendingTask, null)
				.andExpect(status().isForbidden());
		callAs(memberB, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks/" + acceptedTask, null)
				.andExpect(status().isForbidden());
	}

	@Test
	void theDestinationLookupStaysLeaderOnlyAndAStaleAcceptanceStillFailsWithTheListedVersion() throws Exception {
		long id = createAssignment(memberC);
		long taskId = taskIdOf(id);

		// GET /v1/assignments/{id} is unchanged: the assignee is forbidden, the Leader gets only {groupId, taskId}.
		callAs(memberC, HttpMethod.GET, "/v1/assignments/" + id, null).andExpect(status().isForbidden());
		callAuthenticated(HttpMethod.GET, "/v1/assignments/" + id, null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.groupId").value(group.getId()))
				.andExpect(jsonPath("$.data.taskId").value(taskId))
				.andExpect(jsonPath("$.data.task").doesNotExist());

		// The assignee views version 0 (list), the Leader edits, accepting the viewed version is stale.
		assertThat(inboxItem(memberC, "", id, ".task.taskVersion")).isEqualTo("0");
		callAuthenticated(HttpMethod.PUT, "/v1/groups/" + group.getId() + "/tasks/" + taskId,
				"{\"taskVersion\":0,\"title\":\"Edited\",\"description\":\"\",\"deadline\":null,\"priority\":\"HIGH\","
						+ "\"category\":\"PROJECT\",\"estimatedDurationMinutes\":90,\"referenceLinks\":[]}")
				.andExpect(status().isOk());
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + id + "/accept", ACCEPT_V0)
				.andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("STALE_VERSION"));
		assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, id))
				.isEqualTo("PENDING");

		// Reading the list again shows the new version and the same group id; accepting that version works.
		assertThat(inboxItem(memberC, "", id, ".task.taskVersion")).isEqualTo("1");
		assertThat(inboxItem(memberC, "", id, ".task.groupId")).isEqualTo(String.valueOf(group.getId()));
		callAs(memberC, HttpMethod.POST, "/v1/assignments/" + id + "/accept", "{\"taskVersion\":1}")
				.andExpect(status().isOk());
	}

	@Test
	void anotherMembersInboxNeverShowsSomeoneElsesAssignmentOrItsGroupId() throws Exception {
		long id = createAssignment(memberC);

		callAs(memberB, HttpMethod.GET, "/v1/assignments", null)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data", hasSize(0)));
		assertThat(inboxItem(memberC, "", id, ".declineReason")).isEqualTo("null");
	}

	private long createAssignment(User assignee) throws Exception {
		String body = callAuthenticated(HttpMethod.POST, "/v1/assignments",
				newTaskBody(group.getId(), assignee.getId()))
				.andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
		return ((Number) JsonPath.read(body, "$.data.id")).longValue();
	}

	private long acceptedAssignment(User assignee) throws Exception {
		long id = createAssignment(assignee);
		callAs(assignee, HttpMethod.POST, "/v1/assignments/" + id + "/accept", ACCEPT_V0).andExpect(status().isOk());
		return id;
	}

	private static String taskStatusUri(long assignmentId) {
		return "/v1/assignments/" + assignmentId + "/task-status";
	}

	private static String taskStatusBody(String status, int version) {
		return "{\"status\":\"" + status + "\",\"version\":" + version + "}";
	}

	/** The task of the assignment is still TODO at version 0 (nothing was written). */
	private void assertTaskUnchanged(long assignmentId) {
		long taskId = taskIdOf(assignmentId);
		assertThat(jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, taskId))
				.isEqualTo("TODO");
		assertThat(jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, taskId)).isZero();
	}

	private long taskIdOf(long assignmentId) {
		Long taskId = jdbc.queryForObject("SELECT task_id FROM task_assignments WHERE id = ?", Long.class,
				assignmentId);
		assertThat(taskId).isNotNull();
		return taskId;
	}

	private static String newTaskBody(long groupId, long assigneeId) {
		return "{\"assigneeUserId\":" + assigneeId + ",\"newTask\":{\"groupId\":" + groupId
				+ ",\"title\":\"Write report\",\"description\":\"\",\"deadline\":\"2026-11-30T11:00:00Z\","
				+ "\"priority\":\"HIGH\",\"category\":\"PROJECT\",\"estimatedDurationMinutes\":90}}";
	}

	private static String reassignBody(long taskId, long assigneeId) {
		return "{\"assigneeUserId\":" + assigneeId + ",\"taskId\":" + taskId + "}";
	}

	private User newUser(String email) {
		User user = userRepository.save(new User(email, "$2a$10$hash", "User " + email, null));
		extraUserIds.add(user.getId());
		return user;
	}

	private GroupMember addMember(TeamGroup g, User user, GroupRole role) {
		return memberRepository.save(new GroupMember(g.getId(), user.getId(), role,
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
