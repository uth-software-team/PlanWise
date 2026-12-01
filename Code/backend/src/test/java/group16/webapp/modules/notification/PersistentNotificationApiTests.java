package group16.webapp.modules.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionTemplate;

/** The real insert on H2 (MODE=PostgreSQL): duplicate delivery, outer transaction and genuine write failures. */
@SpringBootTest
@ActiveProfiles("test")
class PersistentNotificationApiTests {

	@Autowired
	private NotificationApi notificationApi;

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private JdbcTemplate jdbc;

	@Autowired
	private TransactionTemplate tx;

	private Long recipientId;

	@BeforeEach
	void seed() {
		jdbc.update("DELETE FROM notifications");
		recipientId = userRepository.save(new User("persistent-notify@example.com", "$2a$10$hash", "R", null)).getId();
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM notifications");
		userRepository.deleteById(recipientId);
	}

	@Test
	void notifyWritesOneRowWithAStableEventKey() {
		notificationApi.notify(recipientId, NotificationType.TASK_ASSIGNED, "Title", "Body", "TASK_ASSIGNMENT", 7L);

		assertThat(rows()).isEqualTo(1L);
		assertThat(jdbc.queryForObject("SELECT event_key FROM notifications", String.class))
				.isEqualTo("TASK_ASSIGNED:TASK_ASSIGNMENT:7");
		assertThat(jdbc.queryForObject("SELECT is_read FROM notifications", Boolean.class)).isFalse();
		assertThat(jdbc.queryForObject("SELECT read_at FROM notifications", java.sql.Timestamp.class)).isNull();
	}

	@Test
	void duplicateDeliveryLeavesOneRowAndTheOuterTransactionCommits() {
		tx.executeWithoutResult(status -> {
			notificationApi.notify(recipientId, NotificationType.SCHEDULE_PROPOSAL_READY, "T", "B", "SCHEDULE_PROPOSAL", 3L);
			notificationApi.notify(recipientId, NotificationType.SCHEDULE_PROPOSAL_READY, "T2", "B2", "SCHEDULE_PROPOSAL", 3L);
			// The transaction must still be usable after the skipped duplicate.
			jdbc.update("UPDATE users SET full_name = 'Still writable' WHERE id = ?", recipientId);
		});

		assertThat(rows()).isEqualTo(1L);
		assertThat(jdbc.queryForObject("SELECT title FROM notifications", String.class)).isEqualTo("T");
		assertThat(jdbc.queryForObject("SELECT full_name FROM users WHERE id = ?", String.class, recipientId))
				.isEqualTo("Still writable");
	}

	@Test
	void sameEventForADifferentRecipientOrTypeIsNotADuplicate() {
		Long other = userRepository.save(new User("persistent-notify-2@example.com", "$2a$10$hash", "O", null)).getId();
		try {
			notificationApi.notify(recipientId, NotificationType.TASK_ASSIGNED, "T", null, "TASK_ASSIGNMENT", 1L);
			notificationApi.notify(other, NotificationType.TASK_ASSIGNED, "T", null, "TASK_ASSIGNMENT", 1L);
			notificationApi.notify(recipientId, NotificationType.ASSIGNMENT_ACCEPTED, "T", null, "TASK_ASSIGNMENT", 1L);
			assertThat(rows()).isEqualTo(3L);
		} finally {
			jdbc.update("DELETE FROM notifications");
			userRepository.deleteById(other);
		}
	}

	@Test
	void callsWithoutAStableReferenceAreNotDeduplicated() {
		notificationApi.notify(recipientId, NotificationType.TASK_OVERDUE, "T", null, null, null);
		notificationApi.notify(recipientId, NotificationType.TASK_OVERDUE, "T", null, null, null);

		assertThat(rows()).isEqualTo(2L);
	}

	@Test
	void aGenuineWriteFailureRollsTheProducerBack() {
		// A blank title violates ck_notifications_title_not_blank on PostgreSQL; on H2 a NULL title is rejected too.
		assertThatThrownBy(() -> tx.executeWithoutResult(status -> {
			jdbc.update("UPDATE users SET full_name = 'Changed by producer' WHERE id = ?", recipientId);
			notificationApi.notify(recipientId, NotificationType.TASK_ASSIGNED, null, "B", "TASK_ASSIGNMENT", 9L);
		})).isInstanceOf(RuntimeException.class);

		assertThat(rows()).isZero();
		assertThat(jdbc.queryForObject("SELECT full_name FROM users WHERE id = ?", String.class, recipientId))
				.isEqualTo("R");
	}

	private long rows() {
		Long count = jdbc.queryForObject("SELECT COUNT(*) FROM notifications", Long.class);
		return count == null ? 0L : count;
	}
}
