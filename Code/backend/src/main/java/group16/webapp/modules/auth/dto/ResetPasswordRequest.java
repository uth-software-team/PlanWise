package group16.webapp.modules.auth.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * UC-05 reset password ("ResetRequest" in the design doc API overview). {@code token} is the raw value from the
 * reset link. New password: same rule as sign-up, 8–72 characters (72 bytes re-checked in UTF-8 by the service)
 * with an uppercase letter, a digit and a special character ({@link CredentialRules}).
 */
public record ResetPasswordRequest(
        @NotBlank @Size(max = 128) String token,
        @NotBlank @Size(min = 8, max = 72)
        @Pattern(regexp = CredentialRules.PASSWORD_REGEX, message = CredentialRules.PASSWORD_MESSAGE) String newPassword
) {
}
