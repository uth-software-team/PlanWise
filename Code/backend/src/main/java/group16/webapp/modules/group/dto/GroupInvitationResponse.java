package group16.webapp.modules.group.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import group16.webapp.modules.group.entity.GroupInvitationStatus;

import java.time.Instant;

/**
 * One invitation as its viewer may see it; absent fields are omitted from the JSON. {@code viewerRole} is
 * RECIPIENT or LEADER.
 *
 * <p>RECIPIENT sees invitation id, group name and description, inviter display name, status and timestamps, plus
 * {@code groupId} only once the invitation is ACCEPTED. The current LEADER of the invitation's group
 * additionally sees {@code groupId} always and the recipient's id, name and email.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record GroupInvitationResponse(
        Long id,
        String viewerRole,
        String groupName,
        String groupDescription,
        String inviterDisplayName,
        GroupInvitationStatus status,
        Instant createdAt,
        Instant resolvedAt,
        Long groupId,
        Long recipientUserId,
        String recipientFullName,
        String recipientEmail
) {
    public static final String RECIPIENT = "RECIPIENT";
    public static final String LEADER = "LEADER";
}
