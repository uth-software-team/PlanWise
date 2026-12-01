package group16.webapp.modules.notification.dto;

import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.notification.entity.Notification;

import java.time.Instant;

/** A notification as its recipient sees it; the recipient id and the event key stay internal. */
public record NotificationResponse(
        Long id,
        NotificationType type,
        String title,
        String content,
        String referenceType,
        Long referenceId,
        boolean isRead,
        Instant readAt,
        Instant createdAt
) {
    public static NotificationResponse from(Notification n) {
        return new NotificationResponse(n.getId(), n.getType(), n.getTitle(), n.getContent(),
                n.getReferenceType(), n.getReferenceId(), n.isRead(), n.getReadAt(), n.getCreatedAt());
    }
}
