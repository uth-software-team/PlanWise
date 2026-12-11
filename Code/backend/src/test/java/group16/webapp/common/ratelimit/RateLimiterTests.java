package group16.webapp.common.ratelimit;

import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;

class RateLimiterTests {

	private static final Instant T0 = Instant.parse("2026-11-30T10:00:00Z");

	/** Mutable clock for the sliding window. */
	private static final class TestClock extends Clock {
		private Instant now = T0;

		void advance(Duration duration) { now = now.plus(duration); }

		@Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
		@Override public Clock withZone(java.time.ZoneId zone) { return this; }
		@Override public Instant instant() { return now; }
	}

	@Test
	void allowsUpToTheLimitInsideTheWindowThenRejects() {
		RateLimiter limiter = new RateLimiter(new TestClock());
		assertThat(limiter.tryAcquire("k", 3, Duration.ofMinutes(1))).isTrue();
		assertThat(limiter.tryAcquire("k", 3, Duration.ofMinutes(1))).isTrue();
		assertThat(limiter.tryAcquire("k", 3, Duration.ofMinutes(1))).isTrue();
		assertThat(limiter.tryAcquire("k", 3, Duration.ofMinutes(1))).isFalse();
		// Other keys are independent.
		assertThat(limiter.tryAcquire("other", 3, Duration.ofMinutes(1))).isTrue();
	}

	@Test
	void slidingWindowFreesOldHitsAndRejectedHitsAreNotCounted() {
		TestClock clock = new TestClock();
		RateLimiter limiter = new RateLimiter(clock);
		Duration window = Duration.ofMinutes(10);
		assertThat(limiter.tryAcquire("k", 2, window)).isTrue();
		clock.advance(Duration.ofMinutes(5));
		assertThat(limiter.tryAcquire("k", 2, window)).isTrue();
		assertThat(limiter.tryAcquire("k", 2, window)).isFalse();
		// Exactly one window after the first hit, it no longer counts (half-open window).
		clock.advance(Duration.ofMinutes(5));
		assertThat(limiter.tryAcquire("k", 2, window)).isTrue();
		assertThat(limiter.tryAcquire("k", 2, window)).isFalse();
		clock.advance(Duration.ofMinutes(5));
		assertThat(limiter.tryAcquire("k", 2, window)).isTrue();
	}

	@Test
	void zeroWindowAlwaysAllowsAndZeroLimitNeverDoes() {
		RateLimiter limiter = new RateLimiter(new TestClock());
		for (int i = 0; i < 5; i++) {
			assertThat(limiter.tryAcquire("k", 1, Duration.ZERO)).isTrue();
		}
		assertThat(limiter.tryAcquire("z", 0, Duration.ofHours(1))).isFalse();
	}

	@Test
	void resetForgetsCounters() {
		RateLimiter limiter = new RateLimiter(new TestClock());
		assertThat(limiter.tryAcquire("k", 1, Duration.ofHours(1))).isTrue();
		assertThat(limiter.tryAcquire("k", 1, Duration.ofHours(1))).isFalse();
		limiter.reset();
		assertThat(limiter.tryAcquire("k", 1, Duration.ofHours(1))).isTrue();
	}

	@Test
	void sweepDropsExpiredKeysOnceTheMapIsLarge() {
		TestClock clock = new TestClock();
		RateLimiter limiter = new RateLimiter(clock);
		for (int i = 0; i <= RateLimiter.SWEEP_THRESHOLD; i++) {
			limiter.tryAcquire("old-" + i, 1, Duration.ofMinutes(1));
		}
		clock.advance(Duration.ofMinutes(2));
		// The next call sweeps; an old key then starts from zero.
		assertThat(limiter.tryAcquire("new", 1, Duration.ofMinutes(1))).isTrue();
		assertThat(limiter.tryAcquire("old-1", 1, Duration.ofMinutes(1))).isTrue();
	}

	/** AN-01: a sweep started by a short-window call keeps the counters of longer windows that are still running. */
	@Test
	void sweepByAShortWindowCallKeepsLongerWindowCounters() {
		TestClock clock = new TestClock();
		RateLimiter limiter = new RateLimiter(clock);
		Duration fifteenMinutes = Duration.ofMinutes(15);
		assertThat(limiter.tryAcquire("login-email:victim", 1, fifteenMinutes)).isTrue();
		assertThat(limiter.tryAcquire("login-email:victim", 1, fifteenMinutes)).isFalse();
		for (int i = 0; i <= RateLimiter.SWEEP_THRESHOLD; i++) {
			limiter.tryAcquire("short-" + i, 1, Duration.ofSeconds(60));
		}
		clock.advance(Duration.ofSeconds(61));
		// This call sweeps: the expired 60 s keys go, the 15 min counter stays.
		assertThat(limiter.tryAcquire("email-cooldown:x", 1, Duration.ofSeconds(60))).isTrue();
		assertThat(limiter.tryAcquire("short-1", 1, Duration.ofSeconds(60))).isTrue();
		assertThat(limiter.tryAcquire("login-email:victim", 1, fifteenMinutes)).isFalse();
		clock.advance(fifteenMinutes);
		assertThat(limiter.tryAcquire("login-email:victim", 1, fifteenMinutes)).isTrue();
	}
}
