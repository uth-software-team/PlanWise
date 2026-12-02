package group16.webapp.modules.auth.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.dto.AuthResponse;
import group16.webapp.modules.auth.dto.LoginRequest;
import group16.webapp.modules.auth.dto.RegisterRequest;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.common.mail.MailDispatcher;
import group16.webapp.modules.auth.mapper.UserMapper;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.AuthRateLimits;
import group16.webapp.modules.auth.service.AuthService;
import group16.webapp.modules.auth.service.EmailVerificationService;
import group16.webapp.modules.auth.service.JwtService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Optional;

@Service
public class AuthServiceImpl implements AuthService {

    /** BCrypt only uses the first 72 bytes of its input; longer passwords are rejected, not truncated. */
    static final int MAX_PASSWORD_BYTES = 72;

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final EmailVerificationService emailVerificationService;
    private final MailDispatcher mailDispatcher;
    private final AuthRateLimits rateLimits;
    private final TransactionTemplate transactionTemplate;
    private final String frontendBaseUrl;
    /** Compared against when the email is unknown, so response time does not reveal which emails exist. */
    private final String dummyPasswordHash;

    public AuthServiceImpl(UserRepository userRepository, PasswordEncoder passwordEncoder, JwtService jwtService,
                           EmailVerificationService emailVerificationService, MailDispatcher mailDispatcher,
                           AuthRateLimits rateLimits, PlatformTransactionManager transactionManager,
                           @Value("${app.frontend.base-url}") String frontendBaseUrl) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.emailVerificationService = emailVerificationService;
        this.mailDispatcher = mailDispatcher;
        this.rateLimits = rateLimits;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.frontendBaseUrl = OneTimeTokens.stripTrailingSlash(frontendBaseUrl);
        this.dummyPasswordHash = passwordEncoder.encode("planwise-timing-equalizer");
    }

    @Override
    public void register(RegisterRequest request) {
        String email = UserApi.normalizeEmail(request.email());
        String timezone = blankToNull(request.timezone());
        if (timezone != null && !DateUtils.isValidTimezone(timezone)) {
            throw invalidField("timezone", "must be a valid IANA timezone, e.g. Asia/Ho_Chi_Minh");
        }
        if (request.password().getBytes(StandardCharsets.UTF_8).length > MAX_PASSWORD_BYTES) {
            throw invalidField("password", "must be at most " + MAX_PASSWORD_BYTES + " bytes");
        }
        // Hashed in every case, so a taken email does not answer faster than a new one.
        String passwordHash = passwordEncoder.encode(request.password());
        try {
            transactionTemplate.executeWithoutResult(status ->
                    registerInTransaction(email, passwordHash, request.fullName().trim(), timezone));
        } catch (DataIntegrityViolationException e) {
            // Two concurrent sign-ups with the same email: the other one created the account; same public answer.
        }
    }

    private void registerInTransaction(String email, String passwordHash, String fullName, String timezone) {
        Optional<User> existing = userRepository.findByEmail(email);
        if (existing.isPresent()) {
            User user = existing.get();
            if (!user.isActive() || !rateLimits.allowEmail(email)) {
                return;
            }
            if (user.isEmailVerified()) {
                mailDispatcher.sendAfterCommit(AuthEmails.alreadyRegistered(
                        user, frontendBaseUrl + "/login", frontendBaseUrl + "/forgot-password"));
            } else {
                // The password of this second sign-up is ignored: only the owner of the address may finish it.
                emailVerificationService.issueAndSend(user);
            }
            return;
        }
        User user = userRepository.saveAndFlush(new User(email, passwordHash, fullName, timezone));
        if (rateLimits.allowEmail(email)) {
            emailVerificationService.issueAndSend(user);
        }
    }

    @Override
    @Transactional(readOnly = true)
    public AuthResponse login(LoginRequest request, String clientIp) {
        String email = UserApi.normalizeEmail(request.email());
        rateLimits.checkLogin(clientIp, email);
        Optional<User> found = userRepository.findByEmail(email);
        String hash = found.map(User::getPasswordHash).orElse(dummyPasswordHash);
        boolean passwordMatches = request.password().getBytes(StandardCharsets.UTF_8).length <= MAX_PASSWORD_BYTES
                && passwordEncoder.matches(request.password(), hash);
        if (found.isEmpty() || !passwordMatches || !found.get().isActive()) {
            throw new AppException(ErrorCode.INVALID_CREDENTIALS);
        }
        User user = found.get();
        if (!user.isEmailVerified()) {
            // Only after the right password, so this does not reveal which emails are registered.
            throw new AppException(ErrorCode.EMAIL_NOT_VERIFIED);
        }
        JwtService.IssuedToken token = jwtService.issue(user);
        return new AuthResponse(token.value(), AuthResponse.BEARER, token.expiresAt(), UserMapper.toResponse(user));
    }

    private static AppException invalidField(String field, String message) {
        return new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(), Map.of(field, message));
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
