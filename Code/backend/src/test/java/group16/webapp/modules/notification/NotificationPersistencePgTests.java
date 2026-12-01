package group16.webapp.modules.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/** V16 and the idempotent insert on a real PostgreSQL: legacy rows, concurrent duplicates and rollback. */
class NotificationPersistencePgTests extends PostgresContainerTest {

	@Autowired
	private NotificationApi notificationApi;

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private JdbcTemplate jdbc;

	@Autowired
	private TransactionTemplate tx;

	private Long userId;

	@BeforeEach
	void seed() {
		jdbc.update("DELETE FROM notifications");
		userId = userRepository.save(new User("notify-pg@example.com", "$2a$10$hash", "Notify Pg", null)).getId();
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM notifications");
		userRepository.deleteById(userId);
	}

	@Test
	void legacyV3StyleRowsStayAndNullEventKeysNeverCollide() {
		// A row written without event_key, exactly as V3-era code did.
		jdbc.update("INSERT INTO notifications (user_id, type, title) VALUES (?, 'TASK_ASSIGNED', 'legacy 1')", userId);
		jdbc.update("INSERT INTO notifications (user_id, type, title) VALUES (?, 'TASK_ASSIGNED', 'legacy 2')", userId);

		assertThat(count()).isEqualTo(2L);
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE event_key IS NULL", Long.class))
				.isEqualTo(2L);
		assertThat(jdbc.queryForObject("SELECT is_read FROM notifications LIMIT 1", Boolean.class)).isFalse();
	}

	@Test
	void duplicateEventKeyIsRejectedByTheUniqueConstraintAndSkippedByTheInsert() {
		assertThatThrownBy(() -> {
			jdbc.update("INSERT INTO notifications (user_id, type, title, event_key) VALUES (?, 'TASK_ASSIGNED', 't', 'k')",
					userId);
			jdbc.update("INSERT INTO notifications (user_id, type, title, event_key) VALUES (?, 'TASK_ASSIGNED', 't', 'k')",
					userId);
		}).hasMessageContaining("uq_notifications_user_event_key");

		jdbc.update("DELETE FROM notifications");
		tx.executeWithoutResult(status -> {
			notificationApi.notify(userId, NotificationType.TASK_ASSIGNED, "T", "B", "TASK_ASSIGNMENT", 5L);
			notificationApi.notify(userId, NotificationType.TASK_ASSIGNED, "T", "B", "TASK_ASSIGNMENT", 5L);
			// A PostgreSQL transaction aborted by an error would reject this statement.
			assertThat(count()).isEqualTo(1L);
		});
		assertThat(count()).isEqualTo(1L);
	}

	@Test
	void concurrentTransactionsDeliveringTheSameEventLeaveExactlyOneRow() throws Exception {
		int threads = 8;
		ExecutorService pool = Executors.newFixedThreadPool(threads);
		CountDownLatch ready = new CountDownLatch(threads);
		CountDownLatch go = new CountDownLatch(1);
		try {
			List<Future<Boolean>> results = new ArrayList<>();
			for (int i = 0; i < threads; i++) {
				Callable<Boolean> task = () -> {
					ready.countDown();
					go.await();
					tx.executeWithoutResult(status -> notificationApi.notify(userId,
							NotificationType.SCHEDULE_PROPOSAL_READY, "T", "B", "SCHEDULE_PROPOSAL", 11L));
					return true;
				};
				results.add(pool.submit(task));
			}
			assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
			go.countDown();
			for (Future<Boolean> result : results) {
				assertThat(result.get(30, TimeUnit.SECONDS)).isTrue();
			}
		} finally {
			pool.shutdownNow();
		}
		assertThat(count()).isEqualTo(1L);
	}

	@Test
	void aRolledBackProducerLeavesNoNotification() {
		assertThatThrownBy(() -> tx.executeWithoutResult(status -> {
			notificationApi.notify(userId, NotificationType.TASK_ASSIGNED, "T", "B", "TASK_ASSIGNMENT", 21L);
			throw new IllegalStateException("producer failed after notifying");
		})).isInstanceOf(IllegalStateException.class);

		assertThat(count()).isZero();
	}

	@Test
	void aGenuineWriteFailureRollsTheProducerBack() {
		assertThatThrownBy(() -> tx.executeWithoutResult(status -> {
			jdbc.update("UPDATE users SET full_name = 'Changed by producer' WHERE id = ?", userId);
			// A blank title violates ck_notifications_title_not_blank: not a duplicate, so it must propagate.
			notificationApi.notify(userId, NotificationType.TASK_ASSIGNED, "   ", "B", "TASK_ASSIGNMENT", 31L);
		})).isInstanceOf(RuntimeException.class);

		assertThat(count()).isZero();
		assertThat(jdbc.queryForObject("SELECT full_name FROM users WHERE id = ?", String.class, userId))
				.isEqualTo("Notify Pg");
	}

	@Test
	void anUnknownRecipientFailsInsteadOfBeingSwallowed() {
		assertThatThrownBy(() -> tx.executeWithoutResult(status -> notificationApi.notify(
				userId + 100_000, NotificationType.TASK_ASSIGNED, "T", "B", "TASK_ASSIGNMENT", 41L)))
				.isInstanceOf(RuntimeException.class);
		assertThat(count()).isZero();
	}

	private long count() {
		Long count = jdbc.queryForObject("SELECT COUNT(*) FROM notifications", Long.class);
		return count == null ? 0L : count;
	}
}
