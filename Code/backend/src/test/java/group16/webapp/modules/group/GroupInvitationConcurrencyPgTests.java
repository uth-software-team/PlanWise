package group16.webapp.modules.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.dto.GroupInvitationRequest;
import group16.webapp.modules.group.dto.GroupInvitationResponse;
import group16.webapp.modules.group.dto.LeaderTransferRequest;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.modules.group.service.GroupInvitationService;
import group16.webapp.modules.group.service.GroupService;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * WP-2a on real PostgreSQL: the V17 table, partial unique index and notification CHECK, and the group-lock ordering of
 * invitation and membership mutations. Same technique as {@code GroupMembershipConcurrencyPgTests}: the first call keeps
 * its transaction (and the group lock) open, the second is proven blocked on the lock, then the first commits and the
 * second re-reads the committed state. Deliberately not {@code @Transactional}.
 */
class GroupInvitationConcurrencyPgTests extends PostgresContainerTest {

	private static final int TIMEOUT_SECONDS = 30;
	private static final String REJECT_CONSTRAINT = "ck_test_reject_invitation_member";

	@Autowired
	private GroupInvitationService invitationService;

	@Autowired
	private GroupService groupService;

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private TeamGroupRepository groupRepository;

	@Autowired
	private GroupMemberRepository memberRepository;

	@Autowired
	private JdbcTemplate jdbc;

	@Autowired
	private PlatformTransactionManager transactionManager;

	private Long groupId;
	private final List<Long> userIds = new ArrayList<>();
	private User leader;
	private User member;
	private User target;

	@AfterEach
	void cleanUp() {
		jdbc.execute("ALTER TABLE group_members DROP CONSTRAINT IF EXISTS " + REJECT_CONSTRAINT);
		for (Long userId : userIds) {
			jdbc.update("DELETE FROM notifications WHERE user_id = ?", userId);
		}
		if (groupId != null) {
			jdbc.update("DELETE FROM group_invitations WHERE group_id = ?", groupId);
			jdbc.update("DELETE FROM group_members WHERE group_id = ?", groupId);
			jdbc.update("DELETE FROM team_groups WHERE id = ?", groupId);
		}
		for (Long userId : userIds) {
			jdbc.update("DELETE FROM users WHERE id = ?", userId);
		}
	}

	// ---------- V17 schema ----------

	@Test
	void pendingUniquenessIsEnforcedByTheDatabaseAndTerminalRowsAreKept() {
		fixture("schema");
		insertInvitation(leader, target, "PENDING");

		assertThatThrownBy(() -> insertInvitation(leader, target, "PENDING"))
				.as("second PENDING row for the same group and recipient")
				.isInstanceOf(DataIntegrityViolationException.class);

		// After resolution a fresh PENDING row is allowed and the terminal rows stay.
		jdbc.update("UPDATE group_invitations SET status = 'DECLINED', resolved_at = CURRENT_TIMESTAMP "
				+ "WHERE group_id = ? AND recipient_user_id = ?", groupId, target.getId());
		insertInvitation(leader, target, "PENDING");
		jdbc.update("UPDATE group_invitations SET status = 'REVOKED', resolved_at = CURRENT_TIMESTAMP "
				+ "WHERE group_id = ? AND recipient_user_id = ? AND status = 'PENDING'", groupId, target.getId());
		insertInvitation(leader, target, "PENDING");
		assertThat(count("SELECT count(*) FROM group_invitations WHERE group_id = ?", groupId)).isEqualTo(3);

		// Another recipient or another group is not blocked.
		insertInvitation(leader, member, "PENDING");
	}

	@Test
	void checkConstraintsRejectInconsistentRows() {
		fixture("checks");

		assertThatThrownBy(() -> insertInvitation(leader, leader, "PENDING"))
				.as("self invitation").isInstanceOf(DataIntegrityViolationException.class);
		assertThatThrownBy(() -> insertInvitation(leader, target, "UNKNOWN"))
				.as("unknown status").isInstanceOf(DataIntegrityViolationException.class);
		assertThatThrownBy(() -> jdbc.update("INSERT INTO group_invitations (group_id, inviter_user_id, "
				+ "recipient_user_id, status) VALUES (?, ?, ?, 'ACCEPTED')", groupId, leader.getId(), target.getId()))
				.as("terminal row without resolved_at").isInstanceOf(DataIntegrityViolationException.class);
		assertThatThrownBy(() -> jdbc.update("INSERT INTO group_invitations (group_id, inviter_user_id, "
				+ "recipient_user_id, status, resolved_at) VALUES (?, ?, ?, 'PENDING', CURRENT_TIMESTAMP)", groupId,
				leader.getId(), target.getId())).as("PENDING row with resolved_at")
				.isInstanceOf(DataIntegrityViolationException.class);
	}

	@Test
	void notificationTypeCheckAcceptsTheNewTypesAndKeepsTheOldOnes() {
		fixture("types");
		for (String type : List.of("TASK_ASSIGNED", "SCHEDULE_CONFLICT", "GROUP_INVITED", "GROUP_INVITE_ACCEPTED",
				"GROUP_INVITE_DECLINED", "GROUP_INVITE_REVOKED")) {
			jdbc.update("INSERT INTO notifications (user_id, type, title, is_read) VALUES (?, ?, 'x', FALSE)",
					target.getId(), type);
		}
		assertThatThrownBy(() -> jdbc.update(
				"INSERT INTO notifications (user_id, type, title, is_read) VALUES (?, 'NOT_A_TYPE', 'x', FALSE)",
				target.getId())).isInstanceOf(DataIntegrityViolationException.class);
	}

	// ---------- duplicate invites ----------

	@Test
	void concurrentDuplicateInviteIsConflictAndLeavesOnePendingRow() throws Exception {
		fixture("dup");

		ErrorCode second = serialized(() -> invite(),
				() -> invitationService.invite(leader.getId(), groupId, request()));

		assertThat(second).isEqualTo(ErrorCode.DATA_CONFLICT);
		assertThat(count("SELECT count(*) FROM group_invitations WHERE group_id = ? AND status = 'PENDING'", groupId))
				.isEqualTo(1);
	}

	// ---------- accept vs accept / revoke / leadership change ----------

	@Test
	void concurrentAcceptsCreateExactlyOneMembership() throws Exception {
		fixture("aa");
		long id = invite().id();

		ErrorCode second = serialized(() -> invitationService.accept(target.getId(), id),
				() -> invitationService.accept(target.getId(), id));

		assertThat(second).isEqualTo(ErrorCode.DATA_CONFLICT);
		assertThat(memberRows()).isEqualTo(1);
		assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND type = 'GROUP_INVITE_ACCEPTED'",
				leader.getId())).isEqualTo(1);
		assertThat(statusOf(id)).isEqualTo("ACCEPTED");
	}

	@Test
	void revokeBeforeAcceptMakesTheAcceptAConflictWithoutMembership() throws Exception {
		fixture("ra");
		long id = invite().id();

		ErrorCode second = serialized(() -> invitationService.revoke(leader.getId(), groupId, id),
				() -> invitationService.accept(target.getId(), id));

		assertThat(second).isEqualTo(ErrorCode.DATA_CONFLICT);
		assertThat(memberRows()).isZero();
		assertThat(statusOf(id)).isEqualTo("REVOKED");
	}

	@Test
	void acceptBeforeRevokeMakesTheRevokeAConflictAndKeepsTheMembership() throws Exception {
		fixture("ar");
		long id = invite().id();

		ErrorCode second = serialized(() -> invitationService.accept(target.getId(), id),
				() -> invitationService.revoke(leader.getId(), groupId, id));

		assertThat(second).isEqualTo(ErrorCode.DATA_CONFLICT);
		assertThat(memberRows()).isEqualTo(1);
		assertThat(statusOf(id)).isEqualTo("ACCEPTED");
	}

	@Test
	void leadershipTransferBeforeAcceptRevokesTheInvitationSoNoMemberIsAdded() throws Exception {
		fixture("ta");
		long id = invite().id();

		ErrorCode second = serialized(
				() -> groupService.transferLeadership(leader.getId(), groupId, new LeaderTransferRequest(member.getId())),
				() -> invitationService.accept(target.getId(), id));

		assertThat(second).isEqualTo(ErrorCode.DATA_CONFLICT);
		assertThat(memberRows()).isZero();
		assertThat(statusOf(id)).isEqualTo("REVOKED");
		assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND type = 'GROUP_INVITE_REVOKED'",
				target.getId())).isEqualTo(1);
	}

	@Test
	void acceptBeforeLeadershipTransferAddsTheMemberAndTheTransferStillSucceeds() throws Exception {
		fixture("at");
		long id = invite().id();

		ErrorCode second = serialized(() -> invitationService.accept(target.getId(), id),
				() -> groupService.transferLeadership(leader.getId(), groupId, new LeaderTransferRequest(member.getId())));

		assertThat(second).isNull();
		assertThat(memberRows()).isEqualTo(1);
		assertThat(statusOf(id)).isEqualTo("ACCEPTED");
		assertThat(count("SELECT count(*) FROM group_members WHERE group_id = ? AND role = 'LEADER' AND status = 'ACTIVE'",
				groupId)).isEqualTo(1);
	}

	@Test
	void leaderLeavingBeforeAcceptRevokesTheInvitation() throws Exception {
		fixture("la");
		long id = invite().id();

		ErrorCode second = serialized(
				() -> groupService.removeMember(leader.getId(), groupId, leader.getId(), member.getId()),
				() -> invitationService.accept(target.getId(), id));

		assertThat(second).isEqualTo(ErrorCode.DATA_CONFLICT);
		assertThat(memberRows()).isZero();
		assertThat(statusOf(id)).isEqualTo("REVOKED");
	}

	// ---------- rollback ----------

	@Test
	void failedMembershipWriteRollsBackTheWholeAccept() {
		fixture("rb");
		long id = invite().id();
		// Rejects new membership rows of the recipient only (NOT VALID: existing rows are not checked).
		jdbc.execute("ALTER TABLE group_members ADD CONSTRAINT " + REJECT_CONSTRAINT
				+ " CHECK (user_id <> " + target.getId() + ") NOT VALID");

		assertThatThrownBy(() -> invitationService.accept(target.getId(), id))
				.isInstanceOf(DataIntegrityViolationException.class);

		assertThat(statusOf(id)).as("invitation transition rolled back").isEqualTo("PENDING");
		assertThat(memberRows()).isZero();
		assertThat(count("SELECT count(*) FROM notifications WHERE user_id = ? AND type = 'GROUP_INVITE_ACCEPTED'",
				leader.getId())).isZero();
	}

	// ---------- legacy membership and re-invite ----------

	@Test
	void legacyMembersKeepTheirRowsAndInvitationsCanBeReissuedAfterDeclineAndRevoke() {
		fixture("legacy");
		long legacyMemberId = memberRepository.findByGroupIdAndUserId(groupId, member.getId()).orElseThrow().getId();

		long first = invite().id();
		invitationService.decline(target.getId(), first);
		long second = invite().id();
		invitationService.revoke(leader.getId(), groupId, second);
		long third = invite().id();
		invitationService.accept(target.getId(), third);

		assertThat(List.of(statusOf(first), statusOf(second), statusOf(third)))
				.containsExactly("DECLINED", "REVOKED", "ACCEPTED");
		assertThat(memberRows()).isEqualTo(1);
		assertThat(memberRepository.findByGroupIdAndUserId(groupId, member.getId()).orElseThrow().getId())
				.isEqualTo(legacyMemberId);
		assertThat(count("SELECT count(*) FROM group_members WHERE group_id = ? AND role = 'LEADER' AND status = 'ACTIVE'",
				groupId)).isEqualTo(1);
	}

	// ---------- helpers ----------

	private GroupInvitationResponse invite() {
		return invitationService.invite(leader.getId(), groupId, request());
	}

	private GroupInvitationRequest request() {
		return new GroupInvitationRequest(target.getEmail());
	}

	private void insertInvitation(User inviter, User recipient, String status) {
		jdbc.update("INSERT INTO group_invitations (group_id, inviter_user_id, recipient_user_id, status) "
				+ "VALUES (?, ?, ?, ?)", groupId, inviter.getId(), recipient.getId(), status);
	}

	private int memberRows() {
		return count("SELECT count(*) FROM group_members WHERE group_id = ? AND user_id = ? AND role = 'MEMBER' "
				+ "AND status = 'ACTIVE'", groupId, target.getId());
	}

	private String statusOf(long invitationId) {
		return jdbc.queryForObject("SELECT status FROM group_invitations WHERE id = ?", String.class, invitationId);
	}

	private int count(String sql, Object... args) {
		return jdbc.queryForObject(sql, Integer.class, args);
	}

	/** The leader leads the group; {@code member} is a legacy ACTIVE MEMBER; {@code target} has no membership. */
	private void fixture(String prefix) {
		leader = newUser("pg-inv-" + prefix + "-leader@example.com");
		member = newUser("pg-inv-" + prefix + "-member@example.com");
		target = newUser("pg-inv-" + prefix + "-target@example.com");
		groupId = groupRepository.save(new TeamGroup(leader.getId(), "Invitations", "pg fixture")).getId();
		Instant t = Instant.now().truncatedTo(ChronoUnit.MILLIS);
		memberRepository.save(new GroupMember(groupId, leader.getId(), GroupRole.LEADER, t));
		memberRepository.save(new GroupMember(groupId, member.getId(), GroupRole.MEMBER, t.plusSeconds(1)));
	}

	private User newUser(String email) {
		User user = userRepository.save(new User(email, "$2a$10$hash", "Pg " + email, null));
		userIds.add(user.getId());
		return user;
	}

	/**
	 * Runs {@code first} in a transaction kept open (holding the group lock), starts {@code second}, waits until
	 * PostgreSQL reports it blocked on a lock, then commits {@code first}. No sleeps; every wait is bounded.
	 * Returns null when {@code second} succeeded, else its AppException code.
	 */
	private ErrorCode serialized(Runnable first, Runnable second) throws Exception {
		CountDownLatch firstDone = new CountDownLatch(1);
		CountDownLatch commitFirst = new CountDownLatch(1);
		ExecutorService executor = Executors.newFixedThreadPool(2);
		try {
			Future<?> firstTx = executor.submit(() -> new TransactionTemplate(transactionManager).executeWithoutResult(tx -> {
				first.run();
				firstDone.countDown();
				await(commitFirst);
			}));
			assertThat(firstDone.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)).as("first call ran").isTrue();

			Future<ErrorCode> secondTx = executor.submit(() -> {
				try {
					second.run();
					return null;
				} catch (AppException e) {
					return e.getErrorCode();
				}
			});
			awaitBlockedOnLock();
			assertThat(secondTx.isDone()).as("second call is blocked until the first commits").isFalse();

			commitFirst.countDown();
			firstTx.get(TIMEOUT_SECONDS, TimeUnit.SECONDS);
			return secondTx.get(TIMEOUT_SECONDS, TimeUnit.SECONDS);
		} finally {
			commitFirst.countDown();
			executor.shutdownNow();
			assertThat(executor.awaitTermination(TIMEOUT_SECONDS, TimeUnit.SECONDS)).isTrue();
		}
	}

	private static void await(CountDownLatch latch) {
		try {
			if (!latch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
				throw new IllegalStateException("timed out waiting for the test to release the transaction");
			}
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			throw new IllegalStateException(e);
		}
	}

	/** Polls (bounded) until some PostgreSQL backend waits on a lock held by another transaction on team_groups. */
	private void awaitBlockedOnLock() {
		long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT_SECONDS);
		while (System.nanoTime() < deadline) {
			Integer waiting = jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"
					+ " AND datname = current_database() AND query ILIKE '%team_groups%'", Integer.class);
			if (waiting != null && waiting > 0) {
				return;
			}
			java.util.concurrent.locks.LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(20));
		}
		throw new IllegalStateException("the second transaction never blocked on the group lock");
	}
}
