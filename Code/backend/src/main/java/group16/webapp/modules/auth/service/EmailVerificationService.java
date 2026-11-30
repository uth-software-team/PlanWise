package group16.webapp.modules.auth.service;

import group16.webapp.modules.auth.dto.ResendVerificationRequest;
import group16.webapp.modules.auth.dto.VerifyEmailRequest;
import group16.webapp.modules.auth.entity.User;

/** Email verification (TV1 2026-11-30): a new account can sign in only after confirming its address. */
public interface EmailVerificationService {

    /**
     * Issues a new verification link for {@code user} (older unused links stop working) and emails it after the
     * current transaction commits. Must run inside a transaction. Does not apply the per-email limit.
     */
    void issueAndSend(User user);

    /** Always returns normally; sends a new link only to an active, unverified account within the email limit. */
    void resend(ResendVerificationRequest request);

    /** Confirms the address. Unknown, expired or used token, or inactive account → 400 INVALID_INPUT {@code token}. */
    void verify(VerifyEmailRequest request);
}
