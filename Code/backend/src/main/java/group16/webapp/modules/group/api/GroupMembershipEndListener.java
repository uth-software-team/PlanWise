package group16.webapp.modules.group.api;

/**
 * Port implemented by modules that must react when a user stops being an ACTIVE member of a group (WP-4: the
 * assignment module ends the member's PENDING/ACCEPTED assignments). The group module calls it inside the
 * membership transaction, after the group row has been locked FOR UPDATE and before the membership row is
 * deactivated, so the lock order is group, then assignment, then proposal, task and session rows.
 */
public interface GroupMembershipEndListener {

    /** Why the membership ends. */
    enum Kind {
        /** The member left on their own ({@code DELETE .../members/{self}}). */
        LEFT,
        /** The LEADER removed the member. */
        REMOVED
    }

    /**
     * Called with the group locked FOR UPDATE, inside the caller's transaction.
     *
     * @param actorUserId        the user who performed the leave/removal
     * @param leaderAfterUserId  the ACTIVE LEADER once this membership has ended: the current LEADER for a removal or
     *                           a MEMBER leaving, the successor when the LEADER leaves (audit TGE-05); {@code null}
     *                           only when the leaving LEADER was the group's last ACTIVE member (audit TGE-03), so the
     *                           group has no member afterwards
     */
    void onMembershipEnding(Long groupId, Long userId, Kind kind, Long actorUserId, Long leaderAfterUserId);
}
