package group16.webapp.modules.group.api;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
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

    /**
     * Lock protocol (WP-3, replaces the D17 order): takes {@code SELECT ... FOR SHARE} on the given groups in
     * ascending id order, without checking any membership. Every command that is not a membership mutation takes
     * the groups it touches with this method (or {@link #requireMemberLocked}) before any assignment, proposal,
     * task or session row. Must run inside the caller's transaction.
     *
     * @throws group16.webapp.common.exception.AppException RESOURCE_NOT_FOUND if a group does not exist
     */
    void lockGroupsShared(Collection<Long> groupIds);

    /**
     * Takes the group {@code FOR UPDATE} (the membership-mutation mode) without checking any membership. Used by
     * the one non-membership command that must also exclude concurrent assignment creation for the group, the
     * task cancel (WP-4). Never upgrade a {@link #lockGroupsShared} lock: choose the mode up front.
     * Must run inside the caller's transaction.
     */
    void lockGroupExclusive(Long groupId);

    /** The ACTIVE LEADER of the group (D16), if any. Unlocked read; use it after the group lock. */
    Optional<Long> activeLeaderId(Long groupId);

    /**
     * When the user's current admission to the group began ({@code group_members.joined_at}); empty unless the user
     * is an ACTIVE member. A rejoin resets it, so an assignment created before it belongs to an earlier admission.
     */
    Optional<Instant> activeJoinedAt(Long groupId, Long userId);

    /** {@link #activeJoinedAt} for every group the user is an ACTIVE member of (groupId to joinedAt). */
    Map<Long, Instant> activeJoinedAtByGroup(Long userId);

    /** Current name of the group (WP-6a history snapshot); empty for a missing group. Unlocked read. */
    default Optional<String> groupName(Long groupId) {
        return Optional.empty();
    }
}
