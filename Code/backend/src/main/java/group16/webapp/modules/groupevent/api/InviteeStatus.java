package group16.webapp.modules.groupevent.api;

/**
 * An invitee's response. Only ACCEPTED (of a SCHEDULED event) reserves time. WITHDRAWN: the invitee's membership
 * ended while the event was still ahead; it never comes back.
 */
public enum InviteeStatus {
    PENDING,
    ACCEPTED,
    DECLINED,
    WITHDRAWN
}
