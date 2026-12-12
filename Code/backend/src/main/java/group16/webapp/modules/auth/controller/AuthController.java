package group16.webapp.modules.auth.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.modules.auth.dto.AuthResponse;
import group16.webapp.modules.auth.dto.ForgotPasswordRequest;
import group16.webapp.modules.auth.dto.LoginRequest;
import group16.webapp.modules.auth.dto.RegisterRequest;
import group16.webapp.modules.auth.dto.ResendVerificationRequest;
import group16.webapp.modules.auth.dto.ResetPasswordRequest;
import group16.webapp.modules.auth.dto.VerifyEmailRequest;
import group16.webapp.modules.auth.service.AuthRateLimits;
import group16.webapp.modules.auth.service.AuthService;
import group16.webapp.modules.auth.service.EmailVerificationService;
import group16.webapp.modules.auth.service.PasswordResetService;
import io.swagger.v3.oas.annotations.security.SecurityRequirements;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * UC-05 account endpoints. register/login/password/**, email/** are public; logout requires a valid token
 * (SecurityConfig). {@code @SecurityRequirements} (empty) and {@code @ResponseStatus} only align the OpenAPI document
 * with that runtime behavior; the returned ResponseEntity still sets the actual status.
 * Email-sending endpoints answer the same body for every email (no account enumeration, TV1 2026-11-30) and are
 * limited per client IP (429 TOO_MANY_REQUESTS). The client IP is {@code getRemoteAddr()}: the socket address, or the
 * {@code X-Forwarded-For} client when the connection comes from a trusted internal proxy
 * ({@code server.forward-headers-strategy=native}, audit PM-01).
 */
@RestController
@RequestMapping("/v1/auth")
public class AuthController {

    /** One public answer for every sign-up, new or taken email (TV1 2026-11-30). */
    static final String REGISTER_MESSAGE =
            "If the email can be used, a confirmation link has been sent. Please check your inbox";

    /** BR-14: one public answer for every email, registered or not. */
    static final String FORGOT_PASSWORD_MESSAGE =
            "If the email belongs to an active account, a password reset link has been sent";

    /** One public answer for every email, registered, verified or not. */
    static final String RESEND_VERIFICATION_MESSAGE =
            "If the email belongs to an unconfirmed account, a new confirmation link has been sent";

    private final AuthService authService;
    private final PasswordResetService passwordResetService;
    private final EmailVerificationService emailVerificationService;
    private final AuthRateLimits rateLimits;

    public AuthController(AuthService authService, PasswordResetService passwordResetService,
                          EmailVerificationService emailVerificationService, AuthRateLimits rateLimits) {
        this.authService = authService;
        this.passwordResetService = passwordResetService;
        this.emailVerificationService = emailVerificationService;
        this.rateLimits = rateLimits;
    }

    /** 202 with the same body whether or not the email is taken; the account can sign in after confirming it. */
    @PostMapping("/register")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @SecurityRequirements
    public ResponseEntity<ApiResponse<Void>> register(@Valid @RequestBody RegisterRequest request,
                                                      HttpServletRequest http) {
        rateLimits.checkIp("register", http.getRemoteAddr());
        authService.register(request);
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(ApiResponse.ok(REGISTER_MESSAGE, null));
    }

    @PostMapping("/login")
    @SecurityRequirements
    public ApiResponse<AuthResponse> login(@Valid @RequestBody LoginRequest request, HttpServletRequest http) {
        return ApiResponse.ok("Logged in", authService.login(request, http.getRemoteAddr()));
    }

    /** 204 once the address is confirmed; 400 INVALID_INPUT {@code token} for an invalid, expired or used link. */
    @PostMapping("/email/verify")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @SecurityRequirements
    public ResponseEntity<Void> verifyEmail(@Valid @RequestBody VerifyEmailRequest request) {
        emailVerificationService.verify(request);
        return ResponseEntity.noContent().build();
    }

    /** Always 202 with the same body; a new link only goes to an active, unconfirmed account. */
    @PostMapping("/email/verification/resend")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @SecurityRequirements
    public ResponseEntity<ApiResponse<Void>> resendVerification(@Valid @RequestBody ResendVerificationRequest request,
                                                                HttpServletRequest http) {
        rateLimits.checkIp("resend-verification", http.getRemoteAddr());
        emailVerificationService.resend(request);
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(ApiResponse.ok(RESEND_VERIFICATION_MESSAGE, null));
    }

    /** UC-05 / BR-14: always 202 with the same body; the link is emailed to active accounts only. */
    @PostMapping("/password/forgot")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @SecurityRequirements
    public ResponseEntity<ApiResponse<Void>> forgotPassword(@Valid @RequestBody ForgotPasswordRequest request,
                                                            HttpServletRequest http) {
        rateLimits.checkIp("forgot-password", http.getRemoteAddr());
        passwordResetService.requestReset(request);
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(ApiResponse.ok(FORGOT_PASSWORD_MESSAGE, null));
    }

    /**
     * UC-05 / BR-14: 204 on success, and every older session of the account stops working; 400 INVALID_INPUT (one
     * message) for an invalid, expired or used token.
     */
    @PostMapping("/password/reset")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @SecurityRequirements
    public ResponseEntity<Void> resetPassword(@Valid @RequestBody ResetPasswordRequest request) {
        passwordResetService.resetPassword(request);
        return ResponseEntity.noContent().build();
    }

    /** Stateless JWT (G7): the client discards its token; the server keeps no session to end. */
    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public ResponseEntity<Void> logout() {
        return ResponseEntity.noContent().build();
    }
}
