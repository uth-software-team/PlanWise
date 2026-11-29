package group16.webapp.modules.auth.service;

import group16.webapp.modules.auth.dto.AuthResponse;
import group16.webapp.modules.auth.dto.LoginRequest;
import group16.webapp.modules.auth.dto.RegisterRequest;

public interface AuthService {

    /**
     * Sign-up (TV1 2026-11-30). Returns normally whether or not the email is taken, so the answer never reveals an
     * account: a new email gets an unverified account and a verification link; a taken, verified email gets an
     * "you already have an account" email; a taken, unverified one gets a new verification link. Emails respect the
     * per-email limit. 400 INVALID_INPUT for invalid fields only.
     */
    void register(RegisterRequest request);

    /**
     * 401 INVALID_CREDENTIALS for unknown email, wrong password or inactive account (same message); 403
     * EMAIL_NOT_VERIFIED for the right password of an unverified account; 429 TOO_MANY_REQUESTS over the limits.
     */
    AuthResponse login(LoginRequest request, String clientIp);
}
