package group16.webapp.modules.auth.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.ratelimit.RateLimiter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;

/**
 * Limits of the public auth endpoints (SA-01, TV1 2026-11-30), values from {@code app.auth.rate-limit.*}.
 * <ul>
 *   <li>Per client IP: login, and each email-sending endpoint (register, resend, forgot). Over the limit → 429.</li>
 *   <li>Per email address, login attempts → 429 for any address, registered or not (no enumeration).</li>
 *   <li>Per email address, emails sent: a cooldown plus an hourly cap. Over the limit the email is silently not
 *       sent and the endpoint still answers 202 with its usual body, so the limit does not reveal accounts.</li>
 * </ul>
 * Email keys use a SHA-256 of the normalized address, so the limiter never holds plain addresses.
 */
@Component
public class AuthRateLimits {

    private final RateLimiter limiter;
    private final int ipRequestsPerHour;
    private final int loginPerIp;
    private final int loginPerEmail;
    private final Duration loginWindow;
    private final Duration emailCooldown;
    private final int emailsPerHour;

    public AuthRateLimits(RateLimiter limiter,
                          @Value("${app.auth.rate-limit.ip-requests-per-hour}") int ipRequestsPerHour,
                          @Value("${app.auth.rate-limit.login-per-ip}") int loginPerIp,
                          @Value("${app.auth.rate-limit.login-per-email}") int loginPerEmail,
                          @Value("${app.auth.rate-limit.login-window}") Duration loginWindow,
                          @Value("${app.auth.rate-limit.email-cooldown}") Duration emailCooldown,
                          @Value("${app.auth.rate-limit.emails-per-hour}") int emailsPerHour) {
        this.limiter = limiter;
        this.ipRequestsPerHour = ipRequestsPerHour;
        this.loginPerIp = loginPerIp;
        this.loginPerEmail = loginPerEmail;
        this.loginWindow = loginWindow;
        this.emailCooldown = emailCooldown;
        this.emailsPerHour = emailsPerHour;
    }

    /** {@code endpoint} e.g. "register"; throws 429 TOO_MANY_REQUESTS when the IP is over its hourly limit. */
    public void checkIp(String endpoint, String clientIp) {
        if (!limiter.tryAcquire(endpoint + "-ip:" + clientIp, ipRequestsPerHour, Duration.ofHours(1))) {
            throw new AppException(ErrorCode.TOO_MANY_REQUESTS);
        }
    }

    /**
     * Throws 429 when this IP or this (normalized) email has too many recent login attempts. An attempt the IP limit
     * already rejects is not counted for the email, so one IP cannot create email counters without limit (AN-01).
     */
    public void checkLogin(String clientIp, String normalizedEmail) {
        if (!limiter.tryAcquire("login-ip:" + clientIp, loginPerIp, loginWindow)
                || !limiter.tryAcquire("login-email:" + hash(normalizedEmail), loginPerEmail, loginWindow)) {
            throw new AppException(ErrorCode.TOO_MANY_REQUESTS);
        }
    }

    /** True if an email may be sent to this address now (cooldown and hourly cap). Never throws. */
    public boolean allowEmail(String normalizedEmail) {
        String key = hash(normalizedEmail);
        return limiter.tryAcquire("email-cooldown:" + key, 1, emailCooldown)
                && limiter.tryAcquire("email-hour:" + key, emailsPerHour, Duration.ofHours(1));
    }

    private static String hash(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is not available", e);
        }
    }
}
