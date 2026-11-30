package group16.webapp.common.mail;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.RejectedExecutionException;

import static org.assertj.core.api.Assertions.assertThat;

@ExtendWith(OutputCaptureExtension.class)
class MailDispatcherTests {

	private static final EmailMessage MESSAGE = new EmailMessage("email-verification", 7L, "anna@example.com",
			"Subject", "text with https://x/verify-email#token=SECRET", "<p>SECRET</p>");

	private final List<EmailMessage> sent = new ArrayList<>();
	private final MailDispatcher dispatcher = new MailDispatcher(sent::add, Runnable::run);

	@AfterEach
	void clearSynchronization() {
		if (TransactionSynchronizationManager.isSynchronizationActive()) {
			TransactionSynchronizationManager.clearSynchronization();
		}
	}

	@Test
	void withoutTransactionSendsRightAway() {
		dispatcher.sendAfterCommit(MESSAGE);
		assertThat(sent).containsExactly(MESSAGE);
	}

	@Test
	void insideTransactionWaitsForCommit() {
		TransactionSynchronizationManager.initSynchronization();
		dispatcher.sendAfterCommit(MESSAGE);
		assertThat(sent).isEmpty();

		TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);
		assertThat(sent).containsExactly(MESSAGE);
	}

	@Test
	void rolledBackTransactionSendsNothing() {
		TransactionSynchronizationManager.initSynchronization();
		dispatcher.sendAfterCommit(MESSAGE);
		TransactionSynchronizationManager.getSynchronizations()
				.forEach(s -> s.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
		assertThat(sent).isEmpty();
	}

	@Test
	void failedDeliveryIsLoggedWithoutAddressOrBody(CapturedOutput output) {
		MailDispatcher failing = new MailDispatcher(message -> {
			throw new IllegalStateException("550 rejected anna@example.com SECRET");
		}, Runnable::run);

		failing.sendAfterCommit(MESSAGE);

		assertThat(output.getAll()).contains("Email email-verification for user id 7 failed")
				.contains("java.lang.IllegalStateException")
				.doesNotContain("anna@example.com").doesNotContain("SECRET");
	}

	@Test
	void fullQueueDropsTheEmailWithoutFailingTheRequest(CapturedOutput output) {
		MailDispatcher full = new MailDispatcher(sent::add, task -> {
			throw new RejectedExecutionException("full");
		});

		full.sendAfterCommit(MESSAGE);

		assertThat(sent).isEmpty();
		assertThat(output.getAll()).contains("Email email-verification for user id 7 dropped");
	}

	@Test
	void toStringNeverShowsAddressOrBody() {
		assertThat(MESSAGE.toString()).isEqualTo("EmailMessage[kind=email-verification, userId=7]");
	}
}
