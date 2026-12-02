package group16.webapp.modules.assignment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.fail;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.group.dto.LeaderTransferRequest;
import group16.webapp.modules.group.service.GroupService;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * AS-03 on PostgreSQL 16: the assignee's task status change against concurrent revoke, membership removal,
 * leadership transfer and a second status change. Each race test holds the first operation's transaction open
 * (locks kept), checks in pg_stat_activity that the second one really waits on a lock, then commits the first.
 * Expected order semantics: whatever commits first wins; the status change never lands after a committed revoke or
 * removal, and no case deadlocks. Rows are committed (no test transaction) and removed after each test.
 */
class AssignmentTaskStatusPgTests extends PostgresContainerTest {

	private static final long TIMEOUT_SECONDS = 10;

	@Autowired
	private AssignmentService assignmentService;

	@Autowired
	private GroupService groupService;

	@Autowired
	private PlatformTransactionManager transactionManager;

	@Autowired
	private JdbcTemplate jdbc;

	private final List<Long> userIds = new ArrayList<>();
	private long leader;
	private long assignee;
	private long otherMember;
	private long groupId;
	private long taskId;
	private long assignmentId;

	@BeforeEach
	void seed() {
		leader = insertUser("leader");
		assignee = insertUser("assignee");
		otherMember = insertUser("other");
		groupId = jdbc.queryForObject("INSERT INTO team_groups (created_by_user_id, group_name, description) "
				+ "VALUES (?, 'AS-03', '') RETURNING id", Long.class, leader);
		jdbc.update("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'LEADER')", groupId, leader);
		jdbc.update("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'MEMBER')", groupId, assignee);
		jdbc.update("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'MEMBER')", groupId,
				otherMember);
		taskId = jdbc.queryForObject("INSERT INTO tasks (owner_user_id, group_id, title, description, priority, "
				+ "category, estimated_duration_minutes) VALUES (?, ?, 'Report', '', 'HIGH', 'PROJECT', 60) "
				+ "RETURNING id", Long.class, leader, groupId);
		assignmentId = jdbc.queryForObject("INSERT INTO task_assignments (task_id, assignee_user_id, "
				+ "assigned_by_user_id, status, responded_at) VALUES (?, ?, ?, 'ACCEPTED', CURRENT_TIMESTAMP) "
				+ "RETURNING id", Long.class, taskId, assignee, leader);
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM assignment_history WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)",
				groupId);
		jdbc.update("DELETE FROM task_assignments WHERE task_id IN (SELECT id FROM tasks WHERE group_id = ?)",
				groupId);
		jdbc.update("DELETE FROM tasks WHERE group_id = ?", groupId);
		jdbc.update("DELETE FROM group_members WHERE group_id = ?", groupId);
		jdbc.update("DELETE FROM team_groups WHERE id = ?", groupId);
		userIds.forEach(id -> {
			jdbc.update("DELETE FROM notifications WHERE user_id = ?", id);
			jdbc.update("DELETE FROM users WHERE id = ?", id);
		});
		userIds.clear();
	}

	/** C1: the status change holds the assignment lock; the revoke waits, then still revokes. */
	@Test
	void statusChangeBeforeRevokeSucceedsAndTheRevokeStillApplies() throws Exception {
		List<String> results = race(
				() -> changeStatus(TaskStatus.IN_PROGRESS, 0),
				() -> assignmentService.revoke(leader, assignmentId, "Leader revoked for the test"));

		assertThat(results).containsExactly("OK", "OK");
		assertThat(taskStatus()).isEqualTo("IN_PROGRESS");
		assertThat(assignmentStatus()).isEqualTo("REVOKED");
	}

	/** C2: a revoke that holds the row first and commits makes the waiting status change 409; the task is unchanged. */
	@Test
	void revokeBeforeStatusChangeRejectsTheChange() throws Exception {
		List<String> results = race(
				() -> assignmentService.revoke(leader, assignmentId, "Leader revoked for the test"),
				() -> changeStatus(TaskStatus.IN_PROGRESS, 0));

		assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
		assertThat(taskStatus()).isEqualTo("TODO");
		assertThat(taskVersion()).isZero();
	}

	/** C3: a removal already committed: 403, task unchanged. */
	@Test
	void formerMemberCannotChangeTheStatus() {
		groupService.removeMember(leader, groupId, assignee, null);

		assertThat(outcome(() -> changeStatus(TaskStatus.COMPLETED, 0))).isEqualTo(ErrorCode.FORBIDDEN.name());
		assertThat(taskStatus()).isEqualTo("TODO");
	}

	/** C3b: a removal holding the group lock makes the status change wait, then see the removal: 403. */
	@Test
	void removalInProgressBeforeStatusChangeRejectsTheChange() throws Exception {
		List<String> results = race(
				() -> groupService.removeMember(leader, groupId, assignee, null),
				() -> changeStatus(TaskStatus.COMPLETED, 0));

		assertThat(results).containsExactly("OK", ErrorCode.FORBIDDEN.name());
		assertThat(taskStatus()).isEqualTo("TODO");
		assertThat(memberStatus(assignee)).isEqualTo("INACTIVE");
	}

	/** C4: the status change holds the shared group lock; the removal waits, then both apply without a deadlock. */
	@Test
	void statusChangeBeforeRemovalSucceedsAndTheRemovalStillApplies() throws Exception {
		List<String> results = race(
				() -> changeStatus(TaskStatus.COMPLETED, 0),
				() -> groupService.removeMember(leader, groupId, assignee, null));

		assertThat(results).containsExactly("OK", "OK");
		assertThat(taskStatus()).isEqualTo("COMPLETED");
		assertThat(memberStatus(assignee)).isEqualTo("INACTIVE");
	}

	/** C5: two changes with the same version: the second waits, then gets 409 STALE_VERSION; version +1 only. */
	@Test
	void secondChangeWithTheSameVersionIsStale() throws Exception {
		List<String> results = race(
				() -> changeStatus(TaskStatus.IN_PROGRESS, 0),
				() -> changeStatus(TaskStatus.COMPLETED, 0));

		assertThat(results).containsExactly("OK", ErrorCode.STALE_VERSION.name());
		assertThat(taskStatus()).isEqualTo("IN_PROGRESS");
		assertThat(taskVersion()).isEqualTo(1);
	}

	/** C6: a leadership transfer waits for the shared group lock; both complete, no deadlock. */
	@Test
	void statusChangeAndLeadershipTransferBothComplete() throws Exception {
		List<String> results = race(
				() -> changeStatus(TaskStatus.IN_PROGRESS, 0),
				() -> groupService.transferLeadership(leader, groupId, new LeaderTransferRequest(otherMember)));

		assertThat(results).containsExactly("OK", "OK");
		assertThat(taskStatus()).isEqualTo("IN_PROGRESS");
		assertThat(memberRole(otherMember)).isEqualTo("LEADER");
	}

	/** C8 (BE-A1, D18): a removal holding the group lock makes a waiting accept see it: 403, still PENDING. */
	@Test
	void removalInProgressBeforeAcceptRejectsTheAccept() throws Exception {
		long pending = pendingAssignment();
		int version = taskVersion();
		List<String> results = race(
				() -> groupService.removeMember(leader, groupId, assignee, null),
				() -> assignmentService.accept(assignee, pending, version));

		assertThat(results).containsExactly("OK", ErrorCode.FORBIDDEN.name());
		assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, pending))
				.isEqualTo("REVOKED");
		// WP-4 (changes D18): the removal ends the member's open assignments, so the pending one is REVOKED, not left PENDING.
	}

	/** C9 (BE-A1, D18): an accept holding the group share lock makes the removal wait; both apply, no deadlock. */
	@Test
	void acceptBeforeRemovalSucceedsAndTheRemovalStillApplies() throws Exception {
		long pending = pendingAssignment();
		int version = taskVersion();
		List<String> results = race(
				() -> assignmentService.accept(assignee, pending, version),
				() -> groupService.removeMember(leader, groupId, assignee, null));

		assertThat(results).containsExactly("OK", "OK");
		assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, pending))
				.isEqualTo("REVOKED");
		assertThat(memberStatus(assignee)).isEqualTo("INACTIVE");
	}

	/** C7: a failed change rolls back fully and releases its locks: a revoke right after neither waits nor fails. */
	@Test
	void failedChangeRollsBackAndReleasesItsLocks() throws Exception {
		assertThat(outcome(() -> changeStatus(TaskStatus.IN_PROGRESS, 7))).isEqualTo(ErrorCode.STALE_VERSION.name());

		ExecutorService executor = Executors.newSingleThreadExecutor();
		try {
			Future<String> revoke = executor.submit(() -> outcome(() -> assignmentService.revoke(leader, assignmentId, "Leader revoked for the test")));
			assertThat(revoke.get(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isEqualTo("OK");
		} finally {
			executor.shutdownNow();
		}
		assertThat(taskStatus()).isEqualTo("TODO");
		assertThat(taskVersion()).isZero();
	}

	// ---------- helpers ----------

	/** A second group task with a PENDING assignment for the assignee. */
	private long pendingAssignment() {
		Long task = jdbc.queryForObject("INSERT INTO tasks (owner_user_id, group_id, title, description, priority, "
				+ "category, estimated_duration_minutes) VALUES (?, ?, 'Pending', '', 'HIGH', 'PROJECT', 30) "
				+ "RETURNING id", Long.class, leader, groupId);
		Long id = jdbc.queryForObject("INSERT INTO task_assignments (task_id, assignee_user_id, assigned_by_user_id) "
				+ "VALUES (?, ?, ?) RETURNING id", Long.class, task, assignee, leader);
		assertThat(id).isNotNull();
		return id;
	}

	private void changeStatus(TaskStatus status, int version) {
		assignmentService.changeTaskStatus(assignee, assignmentId, new AssignmentTaskStatusRequest(status, version));
	}

	/**
	 * Runs {@code first} in a transaction that stays open after it returns, waits until {@code second} (own
	 * transaction, other thread) blocks on a lock, then commits {@code first}. Returns both outcomes in that order.
	 */
	private List<String> race(Runnable first, Runnable second) throws Exception {
		TransactionTemplate tx = new TransactionTemplate(transactionManager);
		CountDownLatch firstDone = new CountDownLatch(1);
		CountDownLatch releaseFirst = new CountDownLatch(1);
		ExecutorService executor = Executors.newFixedThreadPool(2);
		try {
			Future<String> firstResult = executor.submit(() -> tx.execute(status -> {
				String result = outcome(first);
				firstDone.countDown();
				await(releaseFirst);
				return result;
			}));
			if (!firstDone.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
				fail("the first operation did not finish");
			}
			Future<String> secondResult = executor.submit(() -> outcome(second));
			awaitLockWaiter();
			releaseFirst.countDown();
			return List.of(firstResult.get(TIMEOUT_SECONDS, TimeUnit.SECONDS),
					secondResult.get(TIMEOUT_SECONDS, TimeUnit.SECONDS));
		} finally {
			releaseFirst.countDown();
			executor.shutdownNow();
		}
	}

	/** "OK", the error code name, or details of anything unexpected (shown in the assertion message). */
	private static String outcome(Runnable action) {
		try {
			action.run();
			return "OK";
		} catch (AppException e) {
			return e.getErrorCode().name();
		} catch (OptimisticLockingFailureException e) {
			// Mapped to 409 STALE_VERSION by GlobalExceptionHandler.
			return ErrorCode.STALE_VERSION.name();
		} catch (RuntimeException e) {
			return "UNEXPECTED " + e.getClass().getName() + ": " + e.getMessage();
		}
	}

	/** Polls until a backend of this database waits on a lock (pg test classes run one at a time). */
	private void awaitLockWaiter() throws InterruptedException {
		long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT_SECONDS);
		while (System.nanoTime() < deadline) {
			Integer waiting = jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity"
					+ " WHERE datname = current_database() AND wait_event_type = 'Lock'", Integer.class);
			if (waiting != null && waiting > 0) {
				return;
			}
			Thread.sleep(20);
		}
		fail("the second operation never waited on a lock held by the first one");
	}

	private static void await(CountDownLatch latch) {
		try {
			if (!latch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
				throw new IllegalStateException("release signal not received");
			}
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			throw new IllegalStateException(e);
		}
	}

	private String taskStatus() {
		return jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, taskId);
	}

	private Integer taskVersion() {
		return jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, taskId);
	}

	private String assignmentStatus() {
		return jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, assignmentId);
	}

	private String memberStatus(long userId) {
		return jdbc.queryForObject("SELECT status FROM group_members WHERE group_id = ? AND user_id = ?",
				String.class, groupId, userId);
	}

	private String memberRole(long userId) {
		return jdbc.queryForObject("SELECT role FROM group_members WHERE group_id = ? AND user_id = ?",
				String.class, groupId, userId);
	}

	private long insertUser(String name) {
		Long id = jdbc.queryForObject(
				"INSERT INTO users (email, password_hash, full_name) VALUES (?, 'x', 'AS-03') RETURNING id",
				Long.class, "as03-" + name + "-" + UUID.randomUUID() + "@example.com");
		assertThat(id).isNotNull();
		userIds.add(id);
		return id;
	}
}
