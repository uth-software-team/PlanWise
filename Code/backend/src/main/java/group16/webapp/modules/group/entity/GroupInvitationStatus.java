package group16.webapp.modules.group.entity;

/** State of a group invitation (V17). PENDING is the only non-terminal state. */
public enum GroupInvitationStatus {
    PENDING,
    ACCEPTED,
    DECLINED,
    REVOKED
}
