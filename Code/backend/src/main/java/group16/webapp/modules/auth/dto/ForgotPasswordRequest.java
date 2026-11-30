package group16.webapp.modules.auth.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** UC-05 forgot password ("EmailRequest" in the design doc API overview). */
public record ForgotPasswordRequest(
        @NotBlank @Email(regexp = CredentialRules.EMAIL_REGEX) @Size(max = 255) String email
) {
}
