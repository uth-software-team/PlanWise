package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.ratelimit.RateLimiter;
import group16.webapp.modules.ai.service.AiRateLimits;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

/** AI-03 limits: per account per hour, then a global limit per minute (TV1 2026-12-02). */
class AiRateLimitsTests {

	/** Mutable clock for the sliding windows. */
	private static final class TestClock extends Clock {
		private Instant now = Instant.parse("2026-12-02T10:00:00Z");

		void advance(Duration duration) { now = now.plus(duration); }

		@Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
		@Override public Clock withZone(ZoneId zone) { return this; }
		@Override public Instant instant() { return now; }
	}

	private final TestClock clock = new TestClock();

	private AiRateLimits limits(int perUserPerHour, int globalPerMinute) {
		return new AiRateLimits(new RateLimiter(clock), perUserPerHour, globalPerMinute);
	}

	private static void assertTooMany(Runnable call) {
		assertThatThrownBy(call::run).isInstanceOf(AppException.class)
				.extracting(e -> ((AppException) e).getErrorCode()).isEqualTo(ErrorCode.TOO_MANY_REQUESTS);
	}

	@Test
	void accountOverItsHourlyLimitGets429UntilTheHourHasPassed() {
		AiRateLimits limits = limits(2, 100);
		limits.check(1L);
		clock.advance(Duration.ofMinutes(30));
		limits.check(1L);
		assertTooMany(() -> limits.check(1L));

		clock.advance(Duration.ofMinutes(30));
		assertThatCode(() -> limits.check(1L)).doesNotThrowAnyException();
		assertTooMany(() -> limits.check(1L));
	}

	@Test
	void accountsHaveSeparateCounters() {
		AiRateLimits limits = limits(1, 100);
		limits.check(1L);
		assertTooMany(() -> limits.check(1L));
		assertThatCode(() -> limits.check(2L)).doesNotThrowAnyException();
	}

	@Test
	void globalLimitPerMinuteCoversAllAccounts() {
		AiRateLimits limits = limits(100, 3);
		limits.check(1L);
		limits.check(2L);
		limits.check(3L);
		assertTooMany(() -> limits.check(4L));

		clock.advance(Duration.ofMinutes(1));
		assertThatCode(() -> limits.check(4L)).doesNotThrowAnyException();
	}

	@Test
	void anAccountOverItsLimitDoesNotUseGlobalSlots() {
		AiRateLimits limits = limits(1, 2);
		limits.check(1L);
		for (int i = 0; i < 5; i++) {
			assertTooMany(() -> limits.check(1L));
		}
		assertThatCode(() -> limits.check(2L)).doesNotThrowAnyException();
		assertTooMany(() -> limits.check(3L));
	}
}
