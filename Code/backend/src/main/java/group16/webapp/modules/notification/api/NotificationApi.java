package group16.webapp.modules.notification.api;

/**
 * Public contract for other modules (assignment, schedule, ...) to raise a notification (BR-13).
 * Parameters mirror the ERD table {@code notifications}.
 */
public interface NotificationApi {

    /**
     * Records a notification for one recipient.
     *
     * @param recipientUserId user who receives it (required)
     * @param type            business event (required)
     * @param title           short title shown to the recipient
     * @param content         body text shown to the recipient
     * @param referenceType   optional kind of the related record, e.g. "TASK_ASSIGNMENT"
     * @param referenceId     optional id of the related record
     */
    void notify(Long recipientUserId, NotificationType type, String title, String content,
                String referenceType, Long referenceId);

    /**
     * Like {@link #notify} with an explicit event identity (WP-4): {@code eventKey} (at most 120 characters)
     * replaces the default {@code TYPE:REFERENCE_TYPE:REFERENCE_ID}, so repeated legitimate events about the same
     * record (complete, reopen, complete again) stay distinct while a retried delivery of one event is a no-op.
     * The reference stays navigable. Default body only so existing test stand-ins keep compiling.
     */
    default void notifyEvent(Long recipientUserId, NotificationType type, String title, String content,
                             String referenceType, Long referenceId, String eventKey) {
        notify(recipientUserId, type, title, content, referenceType, referenceId);
    }
}
