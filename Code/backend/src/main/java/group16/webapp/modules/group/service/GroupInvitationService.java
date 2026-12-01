package group16.webapp.modules.group.service;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.modules.group.dto.GroupInvitationRequest;
import group16.webapp.modules.group.dto.GroupInvitationResponse;
import group16.webapp.modules.group.entity.GroupInvitationStatus;

/**
 * Group invitations (WP-2a, IMP-01 / AC-01). A pending invitation grants no access; accepting it is the only way
 * to join a group. Every method takes the authenticated caller's id and answers 401 UNAUTHENTICATED when that
 * account no longer exists or is inactive. Every mutation takes the group row lock first (D16 group-first order)
 * and revalidates the invitation afterwards. Errors: 404 RESOURCE_NOT_FOUND for a missing group, invitation, or
 * target account (and for any invitation the caller may not see); 403 FORBIDDEN when a group path is used by a
 * caller who is not its ACTIVE LEADER; 409 DATA_CONFLICT for a self-invite, an existing ACTIVE member, a second
 * PENDING invitation, or an invitation that is no longer PENDING.
 */
public interface GroupInvitationService {

    /** ACTIVE LEADER only. Saves a PENDING invitation and notifies the recipient; membership is unchanged. */
    GroupInvitationResponse invite(Long callerId, Long groupId, GroupInvitationRequest request);

    /** ACTIVE LEADER only: the group's invitations in one state, newest first (createdAt desc, id desc). */
    PageResponse<GroupInvitationResponse> listForGroup(Long callerId, Long groupId, GroupInvitationStatus status,
                                                      int page, int size);

    /** The caller's own invitations in one state, newest first. */
    PageResponse<GroupInvitationResponse> listForRecipient(Long callerId, GroupInvitationStatus status,
                                                          int page, int size);

    /**
     * The recipient sees the minimal projection; the current LEADER of the invitation's group sees the management
     * projection. Everyone else, former LEADERs included, gets 404.
     */
    GroupInvitationResponse get(Long callerId, Long invitationId);

    /** Recipient only (404 for anyone else): PENDING to ACCEPTED and an ACTIVE MEMBER row, in one transaction. */
    GroupInvitationResponse accept(Long callerId, Long invitationId);

    /** Recipient only (404 for anyone else): PENDING to DECLINED; membership is unchanged. */
    GroupInvitationResponse decline(Long callerId, Long invitationId);

    /** ACTIVE LEADER of {@code groupId} only: PENDING to REVOKED. 404 when the invitation is not in that group. */
    GroupInvitationResponse revoke(Long callerId, Long groupId, Long invitationId);

    /**
     * Revokes every PENDING invitation the outgoing LEADER issued in the group and notifies the recipients. Called
     * by leadership hand-over inside the transaction that already holds the group lock.
     */
    void revokePendingIssuedBy(Long groupId, Long leaderUserId);
}
