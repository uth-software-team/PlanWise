package group16.webapp.modules.auth.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.dto.ForgotPasswordRequest;
import group16.webapp.modules.auth.dto.ResetPasswordRequest;
import group16.webapp.modules.auth.entity.PasswordResetToken;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.PasswordResetTokenRepository;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.PasswordResetService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import java.util.Optional;

/**
 * BR-14: the raw token (32 random bytes, base64url) only appears in the reset link; the database keeps its SHA-256
 * hex. D3: the MVP writes the link to the application log instead of sending an email, so the log must be treated
 * as sensitive while this is in place.
 */
@Service
public class PasswordResetServiceImpl implements PasswordResetService {

    private static final Logger log = LoggerFactory.getLogger(PasswordResetServiceImpl.class);

    static final String INVALID_TOKEN_MESSAGE = "Reset link is invalid or expired. Please request a new one";
    private static final int TOKEN_BYTES = 32;

    private final UserRepository userRepository;
    private final PasswordResetTokenRepository tokenRepository;
    private final PasswordEncoder passwordEncoder;
    private final Duration tokenTtl;
    private final String frontendBaseUrl;
    private final Clock clock;
    private final SecureRandom secureRandom = new SecureRandom();

    @Autowired
    public PasswordResetServiceImpl(UserRepository userRepository,
                                    PasswordResetTokenRepository tokenRepository,
                                    PasswordEncoder passwordEncoder,
                                    @Value("${app.password-reset.token-ttl}") Duration tokenTtl,
                                    @Value("${app.frontend.base-url}") String frontendBaseUrl) {
        this(userRepository, tokenRepository, passwordEncoder, tokenTtl, frontendBaseUrl, Clock.systemUTC());
    }

    public PasswordResetServiceImpl(UserRepository userRepository,
                                    PasswordResetTokenRepository tokenRepository,
                                    PasswordEncoder passwordEncoder,
                                    Duration tokenTtl,
                                    String frontendBaseUrl,
                                    Clock clock) {
        if (tokenTtl == null || tokenTtl.isNegative() || tokenTtl.isZero()) {
            throw new IllegalStateException("app.password-reset.token-ttl must be a positive duration");
        }
        this.userRepository = userRepository;
        this.tokenRepository = tokenRepository;
        this.passwordEncoder = passwordEncoder;
        this.tokenTtl = tokenTtl;
        this.frontendBaseUrl = stripTrailingSlash(frontendBaseUrl);
        this.clock = clock;
    }

    @Override
    @Transactional
    public void requestReset(ForgotPasswordRequest request) {
        Optional<User> found = userRepository.findByEmail(UserApi.normalizeEmail(request.email()));
        if (found.isEmpty() || !found.get().isActive()) {
            return; // BR-14: same public response as for an existing account.
        }
        User user = found.get();
        Instant now = clock.instant();
        tokenRepository.invalidateUnusedTokens(user.getId(), now);

        String rawToken = newRawToken();
        tokenRepository.save(new PasswordResetToken(user.getId(), sha256Hex(rawToken), now, now.plus(tokenTtl)));
        // D3 (MVP): no email service; the link is logged. Never log the email itself.
        log.info("Password reset link for user id {} (valid {} min): {}/reset-password?token={}",
                user.getId(), tokenTtl.toMinutes(), frontendBaseUrl, rawToken);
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
        token.markUsed(now);
        tokenRepository.saveAndFlush(token);
        // Any other link issued for this account stops working too.
        tokenRepository.invalidateUnusedTokens(user.getId(), now);
    }

    private String newRawToken() {
        byte[] bytes = new byte[TOKEN_BYTES];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String sha256Hex(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is not available", e);
        }
    }

    /** Unknown, expired, used token or inactive account: one message, so the cases cannot be told apart. */
    private static AppException invalidToken() {
        return new AppException(ErrorCode.INVALID_INPUT, INVALID_TOKEN_MESSAGE, Map.of("token", "invalid or expired"));
    }

    private static String stripTrailingSlash(String url) {
        String trimmed = url == null ? "" : url.trim();
        return trimmed.endsWith("/") ? trimmed.substring(0, trimmed.length() - 1) : trimmed;
    }
}
