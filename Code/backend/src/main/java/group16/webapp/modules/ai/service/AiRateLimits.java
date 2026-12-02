package group16.webapp.modules.ai.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.ratelimit.RateLimiter;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Limits of AI task parsing (AI-03, TV1 2026-12-02), values from {@code app.ai.rate-limit.*}. Checked before the
 * provider is called, so a rejected request costs no Gemini quota and writes no {@code ai_request_logs} row.
 * <ul>
 *   <li>Per account: keyed by user id, not by IP, so it also works behind the nginx proxy.</li>
 *   <li>Global: protects the quota of the shared API key.</li>
 * </ul>
 * Over either limit → 429 {@code TOO_MANY_REQUESTS}. The account limit is checked first, so one account at its limit
 * does not use up global slots. Counters are in memory (one backend instance, reset on restart), see
 * {@link RateLimiter}.
 */
@Component
public class AiRateLimits {

    static final String USER_KEY_PREFIX = "ai-user:";
    static final String GLOBAL_KEY = "ai-global";

    private final RateLimiter limiter;
    private final int perUserPerHour;
    private final int globalPerMinute;

    public AiRateLimits(RateLimiter limiter,
                        @Value("${app.ai.rate-limit.per-user-per-hour}") int perUserPerHour,
                        @Value("${app.ai.rate-limit.global-per-minute}") int globalPerMinute) {
        this.limiter = limiter;
        this.perUserPerHour = perUserPerHour;
        this.globalPerMinute = globalPerMinute;
    }

    /** @throws AppException {@code TOO_MANY_REQUESTS} when the account or the whole system is over its limit */
    public void check(Long userId) {
        if (!limiter.tryAcquire(USER_KEY_PREFIX + userId, perUserPerHour, Duration.ofHours(1))
                || !limiter.tryAcquire(GLOBAL_KEY, globalPerMinute, Duration.ofMinutes(1))) {
            throw new AppException(ErrorCode.TOO_MANY_REQUESTS);
        }
    }
}
