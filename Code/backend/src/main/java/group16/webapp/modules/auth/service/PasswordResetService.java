package group16.webapp.modules.auth.service;

import group16.webapp.modules.auth.dto.ForgotPasswordRequest;
import group16.webapp.modules.auth.dto.ResetPasswordRequest;

/** UC-05 password recovery (BR-14, team decision D3: the MVP logs the reset link instead of sending an email). */
public interface PasswordResetService {

    /**
     * Issues a new expiring reset token for an active account and logs its link. Does nothing for an unknown or
     * inactive email. Never reveals which case happened (BR-14).
     */
    void requestReset(ForgotPasswordRequest request);

    /**
     * Sets the new password and consumes the token in one transaction. 400 INVALID_INPUT (same message) for an
     * unknown, expired or used token, or an inactive account.
     */
    void resetPassword(ResetPasswordRequest request);
}
