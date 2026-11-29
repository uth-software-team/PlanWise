package group16.webapp.modules.auth.service.impl;

import group16.webapp.common.mail.EmailMessage;
import group16.webapp.modules.auth.entity.User;
import org.junit.jupiter.api.Test;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;

class AuthEmailsTests {

	private final User user = new User("anna@example.com", "$2a$10$hash", "<script>alert(1)</script> Anna", null);

	@Test
	void htmlEscapesTheNameAndKeepsTheLinkInBothParts() {
		EmailMessage message = AuthEmails.verification(user,
				"http://localhost:5173/verify-email#token=abc&x=\"1\"", Duration.ofHours(24));

		assertThat(message.html()).doesNotContain("<script>").contains("&lt;script&gt;")
				.contains("http://localhost:5173/verify-email#token=abc&amp;x=&quot;1&quot;");
		assertThat(message.text()).contains("http://localhost:5173/verify-email#token=abc&x=\"1\"")
				.contains("1 ngày");
		assertThat(message.to()).isEqualTo("anna@example.com");
		assertThat(message.kind()).isEqualTo("email-verification");
	}

	@Test
	void alreadyRegisteredEmailHasNoOneTimeLink() {
		EmailMessage message = AuthEmails.alreadyRegistered(user, "http://f/login", "http://f/forgot-password");
		assertThat(message.text()).contains("http://f/login").contains("http://f/forgot-password")
				.doesNotContain("token=");
	}

	@Test
	void describesDurationsInVietnamese() {
		assertThat(AuthEmails.describe(Duration.ofMinutes(30))).isEqualTo("30 phút");
		assertThat(AuthEmails.describe(Duration.ofHours(24))).isEqualTo("1 ngày");
		assertThat(AuthEmails.describe(Duration.ofHours(2))).isEqualTo("2 giờ");
		assertThat(AuthEmails.describe(Duration.ofMinutes(90))).isEqualTo("90 phút");
	}
}
