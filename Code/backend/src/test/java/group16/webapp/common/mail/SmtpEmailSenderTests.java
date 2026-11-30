package group16.webapp.common.mail;

import org.junit.jupiter.api.Test;
import org.springframework.mail.javamail.JavaMailSenderImpl;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Startup checks: a misconfigured Gmail setup fails fast instead of failing every email later. */
class SmtpEmailSenderTests {

	private final JavaMailSenderImpl mailSender = new JavaMailSenderImpl();

	@Test
	void smtpAuthWithoutCredentialsRefusesToStart() {
		assertThatThrownBy(() -> new SmtpEmailSender(mailSender, "team@gmail.com", "PlanWise", true, "", ""))
				.isInstanceOf(IllegalStateException.class)
				.hasMessageContaining("MAIL_USERNAME or MAIL_PASSWORD");
		assertThatThrownBy(() -> new SmtpEmailSender(mailSender, "team@gmail.com", "PlanWise", true, "team@gmail.com", " "))
				.isInstanceOf(IllegalStateException.class);
	}

	@Test
	void invalidOrMissingSenderRefusesToStart() {
		assertThatThrownBy(() -> new SmtpEmailSender(mailSender, " ", "PlanWise", false, "", ""))
				.isInstanceOf(IllegalStateException.class).hasMessageContaining("MAIL_FROM");
		assertThatThrownBy(() -> new SmtpEmailSender(mailSender, "not an address", "PlanWise", false, "", ""))
				.isInstanceOf(IllegalStateException.class).hasMessageContaining("MAIL_FROM");
	}

	@Test
	void localMailpitSetupStarts() {
		assertThatCode(() -> new SmtpEmailSender(mailSender, "no-reply@planwise.local", "PlanWise", false, "", ""))
				.doesNotThrowAnyException();
	}
}
