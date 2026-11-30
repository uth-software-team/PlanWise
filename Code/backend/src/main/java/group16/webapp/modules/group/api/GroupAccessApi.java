package group16.webapp.modules.group.api;

import java.util.List;
import java.util.Set;

/**
 * Public contract of the group module for other modules (assignment, GR-04 group availability).
 * Roles are checked per group (team decisions D8, D16). Implemented in GR-03.
 */
public interface GroupAccessApi {

    /**
     * Requires {@code userId} to be an ACTIVE member of {@code groupId}.
     *
     * @throws group16.webapp.common.exception.AppException RESOURCE_NOT_FOUND if the group does not exist,
     *                                                      FORBIDDEN if the user is not an ACTIVE member
     */
    void requireMember(Long groupId, Long userId);

    /**
     * Like {@link #requireMember}, but first takes a shared lock on the group (SELECT ... FOR SHARE) that membership
     * mutations (remove, leave, transfer, add) must wait for, and reads the membership only after it. The result
     * therefore stays true until the caller's transaction ends: use it right before a write that must not happen
     * after the user left the group (AS-03). Must run inside the caller's transaction.
     *
     * @throws group16.webapp.common.exception.AppException RESOURCE_NOT_FOUND if the group does not exist,
     *                                                      FORBIDDEN if the user is not an ACTIVE member
     */
    void requireMemberLocked(Long groupId, Long userId);

    /**
     * Requires {@code userId} to be an ACTIVE LEADER of {@code groupId}. Check it on every request; never infer the
     * right from stored data such as {@code task_assignments.assigned_by_user_id} (after a transfer the former
     * LEADER is a MEMBER).
     *
     * <p>Accepted race (O12a, TV1 2026-11-29): this check does not lock the group, so a leadership transfer that
     * commits between this check and the caller's own write lets the former LEADER complete that one write.
     *
     * @throws group16.webapp.common.exception.AppException RESOURCE_NOT_FOUND if the group does not exist,
     *                                                      FORBIDDEN if the user is not an ACTIVE LEADER
     */
    void requireLeader(Long groupId, Long userId);

    /** Non-throwing check (e.g. validating an assignee); {@code false} for a missing group. */
    boolean isActiveMember(Long groupId, Long userId);

    /** User ids of the ACTIVE members, leaders included; empty for a missing group. */
    List<Long> memberIds(Long groupId);

    /**
     * Ids of the groups where {@code userId} is an ACTIVE member (BE-A1, D18): group work of any other group is
     * ignored for this user. Not locked; use {@link #requireMemberLocked} before a write.
     */
    Set<Long> activeGroupIds(Long userId);
}
