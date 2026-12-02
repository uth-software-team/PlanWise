package group16.webapp.modules.notification.api;

/** Business event behind a notification (design doc enum "NotificationType"). */
public enum NotificationType {
    TASK_ASSIGNED,
    ASSIGNMENT_ACCEPTED,
    ASSIGNMENT_DECLINED,
    ASSIGNMENT_REVOKED,
    DEADLINE_REMINDER,
    TASK_OVERDUE,
    SCHEDULE_PROPOSAL_READY,
    SCHEDULE_CONFLICT,
    GROUP_INVITED,
    GROUP_INVITE_ACCEPTED,
    GROUP_INVITE_DECLINED,
    GROUP_INVITE_REVOKED,
    TASK_COMPLETED,
    TASK_REOPENED,
    TASK_CANCELLED,
    ASSIGNMENT_MEMBERSHIP_ENDED,
    /** WP-5: the content of a group task assigned to the recipient changed. */
    TASK_UPDATED,
    /** Shared group events: invited, an invitee responded (to the current Leader), or the event was cancelled. */
    GROUP_EVENT_INVITED,
    GROUP_EVENT_RESPONDED,
    GROUP_EVENT_CANCELLED
}
