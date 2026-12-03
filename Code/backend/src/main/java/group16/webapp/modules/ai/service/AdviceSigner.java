package group16.webapp.modules.ai.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;

/**
 * Signs the ADVICE answers the assistant issues, so a later turn can forward an earlier answer to the AI as the
 * assistant's own words only when PlanWise really issued exactly that text to the same account.
 *
 * <p>{@code signature = "v1." + base64url(HMAC-SHA256(adviceKey, "advice-v1|userId|ADVICE|issuedAtMillis|sha256(text)"))}
 * with {@code adviceKey = HMAC-SHA256(JWT_SECRET, "planwise-ai-advice-v1")}: a key derived from the existing secret
 * (no new environment variable) and different from the JWT signing key. Verification recomputes it for the
 * authenticated caller (never a client-supplied id) and compares in constant time; an answer older than
 * {@link #TTL} or issued in the future is refused.
 *
 * <p>Limit: this proves the origin of a message labelled ADVICE only. Text a user types or pastes into a USER message
 * cannot be traced back; it is always handled as untrusted user data. Never log the key, a signature or the text.
 */
@Component
public class AdviceSigner {

    /** How long an issued answer may be sent back. */
    public static final Duration TTL = Duration.ofHours(24);

    static final String PREFIX = "v1.";
    private static final String ALGORITHM = "HmacSHA256";
    private static final int MIN_SECRET_BYTES = 32;
    private static final byte[] DERIVATION_LABEL = "planwise-ai-advice-v1".getBytes(StandardCharsets.UTF_8);

    private final SecretKeySpec key;

    public AdviceSigner(@Value("${app.jwt.secret}") String jwtSecret) {
        if (jwtSecret == null || jwtSecret.isBlank()
                || jwtSecret.getBytes(StandardCharsets.UTF_8).length < MIN_SECRET_BYTES) {
            throw new IllegalStateException("JWT_SECRET must be set (at least " + MIN_SECRET_BYTES + " bytes)");
        }
        byte[] derived = hmac(new SecretKeySpec(jwtSecret.getBytes(StandardCharsets.UTF_8), ALGORITHM),
                DERIVATION_LABEL);
        this.key = new SecretKeySpec(derived, ALGORITHM);
    }

    /** Issue time as it travels in JSON: millisecond precision. */
    public static Instant issueTime(Instant now) {
        return Instant.ofEpochMilli(now.toEpochMilli());
    }

    public String sign(long userId, Instant issuedAt, String text) {
        return PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(mac(userId, issuedAt, text));
    }

    /** True only for a well-formed, unexpired signature of exactly this text, issue time and caller. */
    public boolean verify(long userId, Instant issuedAt, String text, String signature, Instant now) {
        if (issuedAt == null || text == null || signature == null || !signature.startsWith(PREFIX)) {
            return false;
        }
        if (issuedAt.isAfter(now) || Duration.between(issuedAt, now).compareTo(TTL) > 0) {
            return false;
        }
        byte[] presented;
        try {
            presented = Base64.getUrlDecoder().decode(signature.substring(PREFIX.length()));
        } catch (IllegalArgumentException ex) {
            return false;
        }
        return MessageDigest.isEqual(mac(userId, issuedAt, text), presented);
    }

    private byte[] mac(long userId, Instant issuedAt, String text) {
        String payload = "advice-v1|" + userId + "|ADVICE|" + issuedAt.toEpochMilli() + "|"
                + AiCallAuditor.sha256Hex(text);
        return hmac(key, payload.getBytes(StandardCharsets.UTF_8));
    }

    private static byte[] hmac(SecretKeySpec key, byte[] data) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(key);
            return mac.doFinal(data);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("HmacSHA256 is not available", ex);
        }
    }
}
