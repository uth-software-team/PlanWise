package group16.webapp.modules.auth.service.impl;

import group16.webapp.common.mail.EmailMessage;
import group16.webapp.modules.auth.entity.User;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.Locale;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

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

	@Test
	void htmlDeclaresTheLanguageOfTheEmail() {
		assertThat(AuthEmails.verification(user, "http://f/verify-email#token=t", Duration.ofMinutes(5)).html())
				.contains("<html lang=\"vi\">");
		assertThat(AuthEmails.verification(user, "http://f/verify-email#token=t", Duration.ofMinutes(5),
				Locale.ENGLISH).html()).contains("<html lang=\"en\">");
	}

	@Test
	void bodiesStartWithoutABlankLine() {
		EmailMessage message = AuthEmails.passwordReset(user, "http://f/reset-password?token=t", Duration.ofMinutes(5));
		assertThat(message.html()).startsWith("<!DOCTYPE html>");
		assertThat(message.text()).doesNotStartWith("\n").doesNotStartWith("\r");
	}

	@Test
	void rejectsLinksThatAreNotHttpWithAHost() {
		for (String link : new String[] {"javascript:alert(1)", "//f/verify-email#token=t", "http://u:p@f/x#token=t",
				"ftp://f/x", "not a url#token=t"}) {
			assertThatThrownBy(() -> AuthEmails.verification(user, link, Duration.ofMinutes(5)))
					.as(link).isInstanceOf(IllegalArgumentException.class).hasMessage("Invalid account email URL");
		}
	}

	@Test
	void describesSecondsEnglishAndRejectsNonPositiveLifetimes() {
		assertThat(AuthEmails.describe(Duration.ofSeconds(45))).isEqualTo("45 giây");
		assertThat(AuthEmails.describe(Duration.ofSeconds(1))).isEqualTo("1 giây");
		assertThat(AuthEmails.describe(Duration.ofMillis(500))).isEqualTo("dưới 1 giây");
		assertThat(AuthEmails.describe(Duration.ofMinutes(1), Locale.ENGLISH)).isEqualTo("1 minute");
		assertThat(AuthEmails.describe(Duration.ofHours(2), Locale.ENGLISH)).isEqualTo("2 hours");
		assertThat(AuthEmails.describe(Duration.ofMillis(500), Locale.ENGLISH)).isEqualTo("less than 1 second");
		assertThatThrownBy(() -> AuthEmails.describe(Duration.ZERO)).isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> AuthEmails.describe(Duration.ofMinutes(-1)))
				.isInstanceOf(IllegalArgumentException.class);
	}
}
