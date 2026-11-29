package group16.webapp.modules.auth.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.modules.auth.dto.AuthResponse;
import group16.webapp.modules.auth.dto.ForgotPasswordRequest;
import group16.webapp.modules.auth.dto.LoginRequest;
import group16.webapp.modules.auth.dto.RegisterRequest;
import group16.webapp.modules.auth.dto.ResetPasswordRequest;
import group16.webapp.modules.auth.dto.UserResponse;
import group16.webapp.modules.auth.service.AuthService;
import group16.webapp.modules.auth.service.PasswordResetService;
import io.swagger.v3.oas.annotations.security.SecurityRequirements;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * UC-05 account endpoints. register/login/password/** are public; logout requires a valid token (SecurityConfig).
 * {@code @SecurityRequirements} (empty) and {@code @ResponseStatus} only align the OpenAPI document with
 * that runtime behavior; the returned ResponseEntity still sets the actual status.
 */
@RestController
@RequestMapping("/v1/auth")
public class AuthController {

    /** BR-14: one public answer for every email, registered or not. */
    static final String FORGOT_PASSWORD_MESSAGE =
            "If the email belongs to an active account, a password reset link has been sent";

    private final AuthService authService;
    private final PasswordResetService passwordResetService;

    public AuthController(AuthService authService, PasswordResetService passwordResetService) {
        this.authService = authService;
        this.passwordResetService = passwordResetService;
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    @SecurityRequirements
    public ResponseEntity<ApiResponse<UserResponse>> register(@Valid @RequestBody RegisterRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.ok("Registered", authService.register(request)));
    }

    @PostMapping("/login")
    @SecurityRequirements
    public ApiResponse<AuthResponse> login(@Valid @RequestBody LoginRequest request) {
        return ApiResponse.ok("Logged in", authService.login(request));
    }

    /** UC-05 / BR-14: always 202 with the same body; the link (D3: logged, not emailed) only goes to active accounts. */
    @PostMapping("/password/forgot")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @SecurityRequirements
    public ResponseEntity<ApiResponse<Void>> forgotPassword(@Valid @RequestBody ForgotPasswordRequest request) {
        passwordResetService.requestReset(request);
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(ApiResponse.ok(FORGOT_PASSWORD_MESSAGE, null));
    }

    /** UC-05 / BR-14: 204 on success; 400 INVALID_INPUT (one message) for an invalid, expired or used token. */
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
