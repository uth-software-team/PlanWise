package group16.webapp.modules.auth.service.impl;

import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;

/**
 * Raw one-time tokens for emailed links (BR-14 reset, email verification): 32 random bytes from {@link SecureRandom},
 * base64url without padding (43 characters). The database keeps only the SHA-256 hex.
 */
final class OneTimeTokens {

    private static final int TOKEN_BYTES = 32;
    private static final SecureRandom RANDOM = new SecureRandom();

    private OneTimeTokens() {}

    static String newRawToken() {
        byte[] bytes = new byte[TOKEN_BYTES];
        RANDOM.nextBytes(bytes);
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

    /**
     * {@code app.frontend.base-url} for emailed links, checked once at startup: http(s), a host, no user info, query or
     * fragment; the trailing slash is removed. A bad value stops the application instead of failing later inside
     * register / resend / forgot-password, where a 500 for existing accounts only would reveal which emails exist.
     */
    static String frontendBaseUrl(String url) {
        String base = stripTrailingSlash(url);
        try {
            URI uri = new URI(base);
            boolean validScheme = "https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme());
            if (validScheme && uri.getHost() != null && uri.getRawUserInfo() == null && uri.getRawQuery() == null
                    && uri.getRawFragment() == null) {
                return base;
            }
        } catch (URISyntaxException ignored) {
            // reported below
        }
        throw new IllegalStateException(
                "app.frontend.base-url (FRONTEND_BASE_URL) must be an http(s) URL with a host, without user info, "
                        + "query or fragment");
    }

    /** {@code https://host/} → {@code https://host}, so links never contain "//". */
    static String stripTrailingSlash(String url) {
        String trimmed = url == null ? "" : url.trim();
        return trimmed.endsWith("/") ? trimmed.substring(0, trimmed.length() - 1) : trimmed;
    }
}
