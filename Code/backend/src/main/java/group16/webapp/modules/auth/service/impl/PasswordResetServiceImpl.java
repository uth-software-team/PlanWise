package group16.webapp.modules.auth.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.mail.MailDispatcher;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.dto.ForgotPasswordRequest;
import group16.webapp.modules.auth.dto.ResetPasswordRequest;
import group16.webapp.modules.auth.entity.PasswordResetToken;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.PasswordResetTokenRepository;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.AuthRateLimits;
import group16.webapp.modules.auth.service.PasswordResetService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;

/**
 * BR-14: the raw token (32 random bytes, base64url) only appears in the reset link; the database keeps its SHA-256
 * hex. The link is emailed after the transaction commits (TV1 2026-11-30, replaces the D3 "log the link" MVP);
 * nothing here logs the link or the address. A reset increments {@code users.token_version}, so every session
 * issued before it is rejected.
 */
@Service
public class PasswordResetServiceImpl implements PasswordResetService {

    static final String INVALID_TOKEN_MESSAGE = "Reset link is invalid or expired. Please request a new one";
    private final UserRepository userRepository;
    private final PasswordResetTokenRepository tokenRepository;
    private final PasswordEncoder passwordEncoder;
    private final MailDispatcher mailDispatcher;
    private final AuthRateLimits rateLimits;
    private final Duration tokenTtl;
    private final String frontendBaseUrl;
    private final Clock clock;
    @Autowired
    public PasswordResetServiceImpl(UserRepository userRepository,
                                    PasswordResetTokenRepository tokenRepository,
                                    PasswordEncoder passwordEncoder,
                                    MailDispatcher mailDispatcher,
                                    AuthRateLimits rateLimits,
                                    @Value("${app.password-reset.token-ttl}") Duration tokenTtl,
                                    @Value("${app.frontend.base-url}") String frontendBaseUrl) {
        this(userRepository, tokenRepository, passwordEncoder, mailDispatcher, rateLimits, tokenTtl, frontendBaseUrl,
                Clock.systemUTC());
    }

    public PasswordResetServiceImpl(UserRepository userRepository,
                                    PasswordResetTokenRepository tokenRepository,
                                    PasswordEncoder passwordEncoder,
                                    MailDispatcher mailDispatcher,
                                    AuthRateLimits rateLimits,
                                    Duration tokenTtl,
                                    String frontendBaseUrl,
                                    Clock clock) {
        if (tokenTtl == null || tokenTtl.isNegative() || tokenTtl.isZero()) {
            throw new IllegalStateException("app.password-reset.token-ttl must be a positive duration");
        }
        this.userRepository = userRepository;
        this.tokenRepository = tokenRepository;
        this.passwordEncoder = passwordEncoder;
        this.mailDispatcher = mailDispatcher;
        this.rateLimits = rateLimits;
        this.tokenTtl = tokenTtl;
        this.frontendBaseUrl = OneTimeTokens.stripTrailingSlash(frontendBaseUrl);
        this.clock = clock;
    }

    @Override
    @Transactional
    public void requestReset(ForgotPasswordRequest request) {
        String email = UserApi.normalizeEmail(request.email());
        Optional<User> found = userRepository.findByEmail(email);
        if (found.isEmpty() || !found.get().isActive()) {
            return; // BR-14: same public response as for an existing account.
        }
        if (!rateLimits.allowEmail(email)) {
            return; // Over the per-email limit: same public response, nothing sent.
        }
        User user = found.get();
        Instant now = clock.instant();
        tokenRepository.invalidateUnusedTokens(user.getId(), now);

        String rawToken = OneTimeTokens.newRawToken();
        tokenRepository.save(new PasswordResetToken(user.getId(), sha256Hex(rawToken), now, now.plus(tokenTtl)));
        String link = frontendBaseUrl + "/reset-password?token=" + rawToken;
        mailDispatcher.sendAfterCommit(AuthEmails.passwordReset(user, link, tokenTtl));
    }

    @Override
    @Transactional
    public void resetPassword(ResetPasswordRequest request) {
        if (request.newPassword().getBytes(StandardCharsets.UTF_8).length > AuthServiceImpl.MAX_PASSWORD_BYTES) {
            throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                    Map.of("newPassword", "must be at most " + AuthServiceImpl.MAX_PASSWORD_BYTES + " bytes"));
        }
        Instant now = clock.instant();
        PasswordResetToken token = tokenRepository.findByTokenHashForUpdate(sha256Hex(request.token()))
                .filter(t -> t.isUsable(now))
                .orElseThrow(PasswordResetServiceImpl::invalidToken);
        User user = userRepository.findById(token.getUserId())
                .filter(User::isActive)
                .orElseThrow(PasswordResetServiceImpl::invalidToken);

        user.changePassword(passwordEncoder.encode(request.newPassword()));
        // The reset link was opened from this mailbox, which proves the address as well.
        user.markEmailVerified(now);
        token.markUsed(now);
        tokenRepository.saveAndFlush(token);
        // Any other link issued for this account stops working too.
        tokenRepository.invalidateUnusedTokens(user.getId(), now);
    }

    static String sha256Hex(String value) {
        return OneTimeTokens.sha256Hex(value);
    }

    /** Unknown, expired, used token or inactive account: one message, so the cases cannot be told apart. */
    private static AppException invalidToken() {
        return new AppException(ErrorCode.INVALID_INPUT, INVALID_TOKEN_MESSAGE, Map.of("token", "invalid or expired"));
    }

}
