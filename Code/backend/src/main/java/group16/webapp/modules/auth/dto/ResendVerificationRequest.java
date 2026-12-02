package group16.webapp.modules.auth.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Asks for a new verification email (TV1 2026-11-30). The answer is the same whether the email exists or not. */
public record ResendVerificationRequest(
        @NotBlank @Email(regexp = CredentialRules.EMAIL_REGEX) @Size(max = 255) String email
) {
}
