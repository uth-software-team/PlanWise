package group16.webapp.modules.group.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** The Leader invites an existing active account by email (WP-2a). Email lookup uses the account normalization. */
public record GroupInvitationRequest(
        @NotBlank @Email @Size(max = 255) String email
) {
}
