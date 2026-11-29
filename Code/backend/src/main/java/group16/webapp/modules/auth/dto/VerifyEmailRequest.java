package group16.webapp.modules.auth.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Email verification: the raw token from the emailed link (TV1 2026-11-30). */
public record VerifyEmailRequest(
        @NotBlank @Size(max = 128) String token
) {
}
