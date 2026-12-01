package group16.webapp.modules.auth.service;

import group16.webapp.modules.auth.repository.UserRepository;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2ErrorCodes;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;

/**
 * Session revocation for stateless JWTs (TV1 2026-11-30): a token is rejected (401 UNAUTHENTICATED) when its "tv"
 * claim differs from the user's current {@code token_version}, which a password reset increments. Costs one
 * primary-key lookup per authenticated request. A token without "tv" (issued before V14) counts as version 0.
 * A token is also rejected when its subject is not a positive user id, or the account is missing or inactive
 * (FIX-02), so every protected route applies the same account check.
 */
@Component
public class TokenVersionValidator implements OAuth2TokenValidator<Jwt> {

    private static final OAuth2Error REVOKED =
            new OAuth2Error(OAuth2ErrorCodes.INVALID_TOKEN, "The token has been revoked", null);

    private final UserRepository userRepository;

    public TokenVersionValidator(UserRepository userRepository) {
        this.userRepository = userRepository;
    }

    @Override
    public OAuth2TokenValidatorResult validate(Jwt jwt) {
        Long userId = parseId(jwt.getSubject());
        if (userId == null) {
            return OAuth2TokenValidatorResult.failure(REVOKED);
        }
        Object claim = jwt.getClaim(JwtService.TOKEN_VERSION_CLAIM);
        long tokenVersion;
        if (claim == null) {
            tokenVersion = 0;
        } else if (claim instanceof Number number) {
            tokenVersion = number.longValue();
        } else {
            return OAuth2TokenValidatorResult.failure(REVOKED);
        }
        return userRepository.findById(userId)
                .filter(user -> user.isActive() && user.getTokenVersion() == tokenVersion)
                .map(user -> OAuth2TokenValidatorResult.success())
                .orElseGet(() -> OAuth2TokenValidatorResult.failure(REVOKED));
    }

    /** The subject must be a positive user id; anything else (missing, non-numeric, zero, negative) is null. */
    private static Long parseId(String subject) {
        if (subject == null) {
            return null;
        }
        try {
            long id = Long.parseLong(subject);
            return id > 0 ? id : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }
}
