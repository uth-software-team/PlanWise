package group16.webapp.modules.dashboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.modules.dashboard.dto.DashboardMetric;
import group16.webapp.modules.dashboard.dto.DashboardSummaryResponse;
import group16.webapp.modules.dashboard.dto.DashboardTaskItemResponse;
import group16.webapp.modules.dashboard.service.DashboardService;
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
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * GET /v1/dashboard/tasks on H2 with real data and real visibility (Task and Assignment APIs), counted at a fixed
 * Clock: every filtered list total equals its summary metric on the same fixture, and the list never widens access.
 * The caller created by AuthenticatedMvcTest is the viewer; another user leads the group and owns the group tasks.
 */
class DashboardTasksListTests extends AuthenticatedMvcTest {

	private static final Instant NOW = Instant.parse("2030-01-01T00:00:00Z");
	private static final Duration MICRO = Duration.of(1, ChronoUnit.MICROS);

	@Autowired private UserRepository userRepository;
	@Autowired private JwtService jwtService;
	@Autowired private TeamGroupRepository groupRepository;
	@Autowired private GroupMemberRepository memberRepository;
	@Autowired private TaskRepository taskRepository;
	@Autowired private TaskAssignmentRepository assignmentRepository;
	@Autowired private TaskApi taskApi;
	@Autowired private ObjectProvider<AssignmentApi> assignmentApi;
	@Autowired private JdbcTemplate jdbc;

	private final List<Long> extraUserIds = new ArrayList<>();

	private DashboardService service;
	private User me;
	private User other;
	private TeamGroup group;
	private TeamGroup leftGroup;

	private Long p1Overdue;
	private Long p2ExactlyNow;
	private Long p3SoonBySecond;
	private Long p4At24h;
	private Long p5After24h;
	private Long p6Completed;
	private Long p7Cancelled;
	private Long p8NoDeadline;
	private Long g1Overdue;
	private Long g2Soon;
	private Long g5Completed;
	private Long pendingTask;
	private Long revokedTask;
	private Long leftGroupTask;
	private Long othersGroupTask;
	private Long othersPersonalOverdue;

	@BeforeEach
	void seed() {
		service = new DashboardService(taskApi, assignmentApi, Clock.fixed(NOW, ZoneOffset.UTC));
		me = userRepository.findByEmail("caller@example.com").orElseThrow();
		other = newUser("other@example.com");
		User third = newUser("third@example.com");
		group = groupRepository.save(new TeamGroup(other.getId(), "Team A", ""));
		addMember(group, other, GroupRole.LEADER);
		addMember(group, me, GroupRole.MEMBER);
		addMember(group, third, GroupRole.MEMBER);
		leftGroup = groupRepository.save(new TeamGroup(other.getId(), "Team Left", ""));
		addMember(leftGroup, other, GroupRole.LEADER);
		addMember(leftGroup, me, GroupRole.MEMBER);

		p1Overdue = task(me, null, "P1 overdue", TaskStatus.TODO, NOW.minusSeconds(1));
		p2ExactlyNow = task(me, null, "P2 exactly now", TaskStatus.IN_PROGRESS, NOW);
		p3SoonBySecond = task(me, null, "P3 soon", TaskStatus.TODO, NOW.plusSeconds(1));
		p4At24h = task(me, null, "P4 at 24h", TaskStatus.IN_PROGRESS, NOW.plus(Duration.ofHours(24)));
		p5After24h = task(me, null, "P5 after 24h", TaskStatus.TODO, NOW.plus(Duration.ofHours(24)).plus(MICRO));
		p6Completed = task(me, null, "P6 done", TaskStatus.COMPLETED, NOW.minus(Duration.ofDays(2)));
		p7Cancelled = task(me, null, "P7 cancelled", TaskStatus.CANCELLED, NOW.minus(Duration.ofDays(1)));
		p8NoDeadline = task(me, null, "P8 no deadline", TaskStatus.TODO, null);

		g1Overdue = task(other, group, "G1 overdue", TaskStatus.TODO, NOW.minus(Duration.ofHours(2)));
		g2Soon = task(other, group, "G2 soon", TaskStatus.IN_PROGRESS, NOW.plus(Duration.ofHours(2)));
		g5Completed = task(other, group, "G5 done", TaskStatus.COMPLETED, NOW.minus(Duration.ofHours(5)));
		assign(g1Overdue, me, "ACCEPTED");
		assign(g2Soon, me, "ACCEPTED");
		assign(g5Completed, me, "ACCEPTED");

		pendingTask = task(other, group, "Pending", TaskStatus.TODO, NOW.minusSeconds(5));
		assign(pendingTask, me, "PENDING");
		revokedTask = task(other, group, "Revoked", TaskStatus.TODO, NOW.minusSeconds(5));
		assign(revokedTask, me, "REVOKED");
		leftGroupTask = task(other, leftGroup, "Left group", TaskStatus.TODO, NOW.minusSeconds(5));
		assign(leftGroupTask, me, "ACCEPTED");
		GroupMember membership = memberRepository.findByGroupIdAndUserId(leftGroup.getId(), me.getId()).orElseThrow();
		membership.deactivate(Instant.now());
		memberRepository.saveAndFlush(membership);

		othersGroupTask = task(other, group, "Assigned to third", TaskStatus.TODO, NOW.minusSeconds(5));
		assign(othersGroupTask, third, "ACCEPTED");
		othersPersonalOverdue = task(other, null, "Other personal", TaskStatus.TODO, NOW.minusSeconds(5));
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

	@Test
	void everyFilteredListTotalMatchesItsSummaryMetricOnTheSameFixtureAndClock() {
		DashboardSummaryResponse summary = service.getSummary(me.getId());

		assertThat(summary.total()).isEqualTo(11);
		assertThat(summary.completed()).isEqualTo(2);
		assertThat(summary.inProgress()).isEqualTo(3);
		assertThat(summary.overdue()).isEqualTo(2);
		assertThat(summary.dueSoon()).isEqualTo(3);

		assertThat(total(DashboardMetric.TOTAL)).isEqualTo(summary.total());
		assertThat(total(DashboardMetric.COMPLETED)).isEqualTo(summary.completed());
		assertThat(total(DashboardMetric.IN_PROGRESS)).isEqualTo(summary.inProgress());
		assertThat(total(DashboardMetric.OVERDUE)).isEqualTo(summary.overdue());
		assertThat(total(DashboardMetric.DUE_SOON)).isEqualTo(summary.dueSoon());
	}

	@Test
	void eachMetricListsExactlyItsTasksWithTheIdentifiersToOpenThem() {
		assertThat(ids(DashboardMetric.TOTAL)).containsExactlyInAnyOrder(p1Overdue, p2ExactlyNow, p3SoonBySecond,
				p4At24h, p5After24h, p6Completed, p7Cancelled, p8NoDeadline, g1Overdue, g2Soon, g5Completed);
		assertThat(ids(DashboardMetric.COMPLETED)).containsExactlyInAnyOrder(p6Completed, g5Completed);
		assertThat(ids(DashboardMetric.IN_PROGRESS)).containsExactlyInAnyOrder(p2ExactlyNow, p4At24h, g2Soon);
		assertThat(ids(DashboardMetric.OVERDUE)).containsExactlyInAnyOrder(p1Overdue, g1Overdue);
		// Exactly now is open but in neither bucket; now + 24h is in, now + 24h + 1 microsecond is out.
		assertThat(ids(DashboardMetric.DUE_SOON)).containsExactlyInAnyOrder(p3SoonBySecond, p4At24h, g2Soon);

		DashboardTaskItemResponse group = item(DashboardMetric.OVERDUE, g1Overdue);
		assertThat(group.groupId()).isEqualTo(this.group.getId());
		assertThat(group.title()).isEqualTo("G1 overdue");
		assertThat(group.status()).isEqualTo(TaskStatus.TODO);
		assertThat(group.deadline()).isEqualTo(NOW.minus(Duration.ofHours(2)));
		DashboardTaskItemResponse personal = item(DashboardMetric.OVERDUE, p1Overdue);
		assertThat(personal.groupId()).isNull();
		assertThat(personal.deadline()).isEqualTo(NOW.minusSeconds(1));
	}

	@Test
	void pendingRevokedFormerMemberAndForeignWorkNeverAppearInAnyList() {
		Set<Long> hidden = Set.of(pendingTask, revokedTask, leftGroupTask, othersGroupTask, othersPersonalOverdue);
		for (DashboardMetric metric : DashboardMetric.values()) {
			assertThat(ids(metric)).as(metric.name()).doesNotContainAnyElementsOf(hidden);
		}
	}

	@Test
	void losingTheMembershipOrTheAssignmentRemovesGroupWorkFromSummaryAndListsTogether() {
		jdbc.update("UPDATE task_assignments SET status = 'REVOKED' WHERE task_id = ?", g2Soon);
		GroupMember membership = memberRepository.findByGroupIdAndUserId(group.getId(), me.getId()).orElseThrow();
		membership.deactivate(Instant.now());
		memberRepository.saveAndFlush(membership);

		DashboardSummaryResponse summary = service.getSummary(me.getId());
		assertThat(summary.total()).isEqualTo(8);
		assertThat(summary.completed()).isEqualTo(1);
		assertThat(summary.inProgress()).isEqualTo(2);
		assertThat(summary.overdue()).isEqualTo(1);
		assertThat(summary.dueSoon()).isEqualTo(2);
		for (DashboardMetric metric : DashboardMetric.values()) {
			assertThat(ids(metric)).as(metric.name()).doesNotContain(g1Overdue, g2Soon, g5Completed);
		}
		assertThat(total(DashboardMetric.TOTAL)).isEqualTo(summary.total());
		assertThat(total(DashboardMetric.DUE_SOON)).isEqualTo(summary.dueSoon());
	}

	@Test
	void otherAccountsSeeOnlyTheirOwnWork() {
		DashboardSummaryResponse summary = service.getSummary(other.getId());
		// Group tasks the other user leads are theirs only when assigned and accepted (none here).
		assertThat(summary.total()).isEqualTo(1);
		assertThat(service.getTasks(other.getId(), DashboardMetric.TOTAL, 0, 20).content())
				.extracting(DashboardTaskItemResponse::taskId).containsExactly(othersPersonalOverdue);
		assertThat(service.getTasks(other.getId(), DashboardMetric.OVERDUE, 0, 20).totalElements())
				.isEqualTo(summary.overdue());
	}

	@Test
	void pagesAreStableAndTotalWithoutGapsOrDuplicates() {
		List<Long> all = service.getTasks(me.getId(), DashboardMetric.TOTAL, 0, 100).content().stream()
				.map(DashboardTaskItemResponse::taskId).toList();
		assertThat(all).hasSize(11);
		// Deadline ascending, no deadline last.
		assertThat(all.get(all.size() - 1)).isEqualTo(p8NoDeadline);
		assertThat(all.get(0)).isEqualTo(p6Completed);

		List<Long> paged = new ArrayList<>();
		for (int page = 0; page < 3; page++) {
			PageResponse<DashboardTaskItemResponse> p = service.getTasks(me.getId(), DashboardMetric.TOTAL, page, 4);
			assertThat(p.totalElements()).isEqualTo(11);
			assertThat(p.totalPages()).isEqualTo(3);
			assertThat(p.last()).isEqualTo(page == 2);
			p.content().forEach(i -> paged.add(i.taskId()));
		}
		assertThat(paged).containsExactlyElementsOf(all);
		// Repeating the call returns the same order; a page past the end is empty but keeps the total.
		assertThat(service.getTasks(me.getId(), DashboardMetric.TOTAL, 1, 4).content())
				.extracting(DashboardTaskItemResponse::taskId).containsExactlyElementsOf(paged.subList(4, 8));
		PageResponse<DashboardTaskItemResponse> beyond = service.getTasks(me.getId(), DashboardMetric.TOTAL, 9, 4);
		assertThat(beyond.content()).isEmpty();
		assertThat(beyond.totalElements()).isEqualTo(11);
	}

	@Test
	void anEmptyMetricIsAnEmptyLastPage() {
		PageResponse<DashboardTaskItemResponse> empty = service.getTasks(other.getId(), DashboardMetric.COMPLETED, 0, 20);
		assertThat(empty.content()).isEmpty();
		assertThat(empty.totalElements()).isZero();
		assertThat(empty.totalPages()).isZero();
		assertThat(empty.last()).isTrue();
	}

	@Test
	void httpListIsAuthenticatedPagedValidatedAndScopedToTheCaller() throws Exception {
		callAs(me, "/v1/dashboard/tasks?metric=TOTAL&size=5")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content", hasSize(5)))
				.andExpect(jsonPath("$.data.page").value(0))
				.andExpect(jsonPath("$.data.size").value(5))
				.andExpect(jsonPath("$.data.totalPages").value(3))
				.andExpect(jsonPath("$.data.content[0].taskId").exists())
				.andExpect(jsonPath("$.data.content[0].title").exists())
				.andExpect(jsonPath("$.data.content[0].status").exists());
		// The system clock decides here, so compare the list with the summary of the same request pair.
		long total = jdbc.queryForObject("SELECT COUNT(*) FROM tasks WHERE owner_user_id = ?", Long.class, me.getId());
		callAs(me, "/v1/dashboard/tasks?metric=TOTAL&size=100")
				.andExpect(jsonPath("$.data.totalElements").value(total + 3));
		callAs(me, "/v1/dashboard/summary").andExpect(jsonPath("$.data.total").value(total + 3));
		callAs(other, "/v1/dashboard/tasks?metric=TOTAL").andExpect(jsonPath("$.data.totalElements").value(1));

		callAs(me, "/v1/dashboard/tasks").andExpect(status().isBadRequest());
		callAs(me, "/v1/dashboard/tasks?metric=NOPE").andExpect(status().isBadRequest());
		callAs(me, "/v1/dashboard/tasks?metric=TOTAL&size=101").andExpect(status().isBadRequest());
		callAs(me, "/v1/dashboard/tasks?metric=TOTAL&page=-1").andExpect(status().isBadRequest());
		mockMvc.perform(get("/v1/dashboard/tasks?metric=TOTAL")).andExpect(status().isUnauthorized());
	}

	// ------------------------------------------------------------------------------------------------ helpers

	private long total(DashboardMetric metric) {
		return service.getTasks(me.getId(), metric, 0, 100).totalElements();
	}

	private Set<Long> ids(DashboardMetric metric) {
		return service.getTasks(me.getId(), metric, 0, 100).content().stream()
				.map(DashboardTaskItemResponse::taskId).collect(Collectors.toSet());
	}

	private DashboardTaskItemResponse item(DashboardMetric metric, Long taskId) {
		return service.getTasks(me.getId(), metric, 0, 100).content().stream()
				.filter(i -> i.taskId().equals(taskId)).findFirst().orElseThrow();
	}

	private Long task(User owner, TeamGroup g, String title, TaskStatus status, Instant deadline) {
		TaskEntity t = new TaskEntity();
		t.setOwnerUserId(owner.getId());
		t.setGroupId(g == null ? null : g.getId());
		t.setTitle(title);
		t.setDescription("");
		t.setDeadline(deadline);
		t.setPriority(TaskPriority.HIGH);
		t.setCategory(TaskCategory.STUDY);
		t.setEstimatedDurationMinutes(45);
		t.setStatus(status);
		return taskRepository.saveAndFlush(t).getId();
	}

	private void assign(Long taskId, User assignee, String statusName) {
		TaskAssignment a = assignmentRepository.saveAndFlush(new TaskAssignment(taskId, assignee.getId(),
				other.getId()));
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
