package group16.webapp.modules.auth.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.mail.MailDispatcher;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.dto.ResendVerificationRequest;
import group16.webapp.modules.auth.dto.VerifyEmailRequest;
import group16.webapp.modules.auth.entity.EmailVerificationToken;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.EmailVerificationTokenRepository;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.AuthRateLimits;
import group16.webapp.modules.auth.service.EmailVerificationService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;

/**
 * Email verification (TV1 2026-11-30). The raw token (32 random bytes, base64url) only appears in the emailed link
 * {@code <frontend>/verify-email#token=...}: the fragment is never sent to a server, so it stays out of access logs.
 * The frontend page posts it only after the user clicks "Xác nhận email", so link scanners that open the link do
 * not confirm anything. The database keeps the SHA-256 hex. Nothing here logs the link or the address.
 */
@Service
public class EmailVerificationServiceImpl implements EmailVerificationService {

    static final String INVALID_TOKEN_MESSAGE = "Verification link is invalid or expired. Please request a new one";

    private final UserRepository userRepository;
    private final EmailVerificationTokenRepository tokenRepository;
    private final MailDispatcher mailDispatcher;
    private final AuthRateLimits rateLimits;
    private final Duration tokenTtl;
    private final String frontendBaseUrl;
    private final Clock clock;

    @Autowired
    public EmailVerificationServiceImpl(UserRepository userRepository,
                                        EmailVerificationTokenRepository tokenRepository,
                                        MailDispatcher mailDispatcher,
                                        AuthRateLimits rateLimits,
                                        @Value("${app.email-verification.token-ttl}") Duration tokenTtl,
                                        @Value("${app.frontend.base-url}") String frontendBaseUrl) {
        this(userRepository, tokenRepository, mailDispatcher, rateLimits, tokenTtl, frontendBaseUrl,
                Clock.systemUTC());
    }

    public EmailVerificationServiceImpl(UserRepository userRepository,
                                        EmailVerificationTokenRepository tokenRepository,
                                        MailDispatcher mailDispatcher,
                                        AuthRateLimits rateLimits,
                                        Duration tokenTtl,
                                        String frontendBaseUrl,
                                        Clock clock) {
        if (tokenTtl == null || tokenTtl.isNegative() || tokenTtl.isZero()) {
            throw new IllegalStateException("app.email-verification.token-ttl must be a positive duration");
        }
        this.userRepository = userRepository;
        this.tokenRepository = tokenRepository;
        this.mailDispatcher = mailDispatcher;
        this.rateLimits = rateLimits;
        this.tokenTtl = tokenTtl;
        this.frontendBaseUrl = OneTimeTokens.stripTrailingSlash(frontendBaseUrl);
        this.clock = clock;
    }

    @Override
    @Transactional
    public void issueAndSend(User user) {
        Instant now = clock.instant();
        tokenRepository.invalidateUnusedTokens(user.getId(), now);
        String rawToken = OneTimeTokens.newRawToken();
        tokenRepository.save(new EmailVerificationToken(
                user.getId(), OneTimeTokens.sha256Hex(rawToken), now, now.plus(tokenTtl)));
        String link = frontendBaseUrl + "/verify-email#token=" + rawToken;
        mailDispatcher.sendAfterCommit(AuthEmails.verification(user, link, tokenTtl));
    }

    @Override
    @Transactional
    public void resend(ResendVerificationRequest request) {
        String email = UserApi.normalizeEmail(request.email());
        Optional<User> found = userRepository.findByEmail(email);
        if (found.isEmpty() || !found.get().isActive() || found.get().isEmailVerified()) {
            return; // Same public answer as for an account that gets a new link.
        }
        if (!rateLimits.allowEmail(email)) {
            return;
        }
        issueAndSend(found.get());
    }

    @Override
    @Transactional
    public void verify(VerifyEmailRequest request) {
        Instant now = clock.instant();
        EmailVerificationToken token = tokenRepository
                .findByTokenHashForUpdate(OneTimeTokens.sha256Hex(request.token()))
                .filter(t -> t.isUsable(now))
                .orElseThrow(EmailVerificationServiceImpl::invalidToken);
        User user = userRepository.findById(token.getUserId())
                .filter(User::isActive)
                .orElseThrow(EmailVerificationServiceImpl::invalidToken);
        user.markEmailVerified(now);
        token.markUsed(now);
        tokenRepository.saveAndFlush(token);
        tokenRepository.invalidateUnusedTokens(user.getId(), now);
    }

    /** Unknown, expired, used token or inactive account: one message, so the cases cannot be told apart. */
    private static AppException invalidToken() {
        return new AppException(ErrorCode.INVALID_INPUT, INVALID_TOKEN_MESSAGE, Map.of("token", "invalid or expired"));
    }
}
