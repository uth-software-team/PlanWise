package group16.webapp.modules.auth.dto;

/**
 * Shared validation rules for credentials (TV1 2026-12-01). Mirrored by the frontend in
 * {@code features/auth/errors.ts} ({@code passwordProblem}, {@code emailProblem}); keep both in sync.
 */
public final class CredentialRules {

    /**
     * New password (sign-up and reset, not login): at least one uppercase letter, one digit 0–9 and one special
     * character (anything that is not a letter, a digit or whitespace). Length (8–72) is checked separately.
     */
    public static final String PASSWORD_REGEX = "(?s)(?=.*\\p{Lu})(?=.*[0-9])(?=.*[^\\p{L}\\p{N}\\s]).*";
    public static final String PASSWORD_MESSAGE =
            "must contain at least one uppercase letter, one digit and one special character";

    /** Applied on top of {@code @Email}: no whitespace, one '@', and a domain ending in a dot plus 2+ letters. */
    public static final String EMAIL_REGEX = "[^@\\s]+@[^@\\s]+\\.[A-Za-z]{2,}";

    private CredentialRules() {}
}
