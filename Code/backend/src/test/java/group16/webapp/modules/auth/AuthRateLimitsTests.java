package group16.webapp.modules.auth;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.ratelimit.RateLimiter;
import group16.webapp.modules.auth.service.AuthRateLimits;
import org.junit.jupiter.api.Test;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AuthRateLimitsTests {

	private final AuthRateLimits limits = new AuthRateLimits(new RateLimiter(),
			2, 3, 2, Duration.ofMinutes(15), Duration.ofMinutes(1), 5);

	@Test
	void ipLimitIsPerEndpointAndThrows429() {
		limits.checkIp("register", "10.0.0.1");
		limits.checkIp("register", "10.0.0.1");
		assertThatThrownBy(() -> limits.checkIp("register", "10.0.0.1"))
				.isInstanceOf(AppException.class)
				.extracting(e -> ((AppException) e).getErrorCode()).isEqualTo(ErrorCode.TOO_MANY_REQUESTS);
		limits.checkIp("forgot-password", "10.0.0.1");
		limits.checkIp("register", "10.0.0.2");
	}

	@Test
	void loginIsLimitedPerEmailForAnyAddressAndPerIp() {
		limits.checkLogin("10.0.0.1", "nobody@example.com");
		limits.checkLogin("10.0.0.2", "nobody@example.com");
		// Third attempt on the same (even unregistered) email from a third IP: 429.
		assertThatThrownBy(() -> limits.checkLogin("10.0.0.3", "nobody@example.com"))
				.isInstanceOf(AppException.class);

		limits.checkLogin("10.0.0.9", "a@example.com");
		limits.checkLogin("10.0.0.9", "b@example.com");
		limits.checkLogin("10.0.0.9", "c@example.com");
		assertThatThrownBy(() -> limits.checkLogin("10.0.0.9", "d@example.com"))
				.isInstanceOf(AppException.class);
	}

	/** AN-01: an attempt the IP limit rejects does not count for the email. */
	@Test
	void loginRejectedByTheIpLimitIsNotCountedForTheEmail() {
		limits.checkLogin("10.0.0.5", "a@example.com");
		limits.checkLogin("10.0.0.5", "b@example.com");
		limits.checkLogin("10.0.0.5", "c@example.com");
		assertThatThrownBy(() -> limits.checkLogin("10.0.0.5", "victim@example.com"))
				.isInstanceOf(AppException.class);
		assertThatThrownBy(() -> limits.checkLogin("10.0.0.5", "victim@example.com"))
				.isInstanceOf(AppException.class);
		// The victim's per-email limit (2) is still unused.
		limits.checkLogin("10.0.0.6", "victim@example.com");
		limits.checkLogin("10.0.0.7", "victim@example.com");
		assertThatThrownBy(() -> limits.checkLogin("10.0.0.8", "victim@example.com"))
				.isInstanceOf(AppException.class);
	}

	@Test
	void emailCooldownAllowsOneEmailPerMinutePerAddress() {
		assertThat(limits.allowEmail("anna@example.com")).isTrue();
		assertThat(limits.allowEmail("anna@example.com")).isFalse();
		assertThat(limits.allowEmail("bob@example.com")).isTrue();
	}

	@Test
	void hourlyEmailCapAppliesEvenWithoutCooldown() {
		AuthRateLimits noCooldown = new AuthRateLimits(new RateLimiter(),
				100, 100, 100, Duration.ofMinutes(15), Duration.ZERO, 3);
		assertThat(noCooldown.allowEmail("anna@example.com")).isTrue();
		assertThat(noCooldown.allowEmail("anna@example.com")).isTrue();
		assertThat(noCooldown.allowEmail("anna@example.com")).isTrue();
		assertThat(noCooldown.allowEmail("anna@example.com")).isFalse();
	}
}
