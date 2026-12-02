package group16.webapp.modules.notification.service.impl;

import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.notification.repository.NotificationRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;

/**
 * Persists notifications inside the producer's transaction (WP-1). The event key is
 * {@code TYPE:REFERENCE_TYPE:REFERENCE_ID}; a repeated delivery of the same event is a no-op through the V16
 * unique constraint, while any real write failure propagates and rolls the producer back. Logs ids only, never
 * the title or content.
 */
@Service
public class PersistentNotificationApi implements NotificationApi {

    private static final Logger log = LoggerFactory.getLogger(PersistentNotificationApi.class);

    private final NotificationRepository repository;

    public PersistentNotificationApi(NotificationRepository repository) {
        this.repository = repository;
    }

    @Override
    @Transactional
    public void notify(Long recipientUserId, NotificationType type, String title, String content,
                       String referenceType, Long referenceId) {
        String eventKey = (referenceType == null || referenceId == null)
                ? null
                : type.name() + ":" + referenceType + ":" + referenceId;
        write(recipientUserId, type, title, content, referenceType, referenceId, eventKey);
    }

    @Override
    @Transactional
    public void notifyEvent(Long recipientUserId, NotificationType type, String title, String content,
                            String referenceType, Long referenceId, String eventKey) {
        if (eventKey != null && eventKey.length() > 120) {
            throw new IllegalArgumentException("eventKey is longer than 120 characters");
        }
        write(recipientUserId, type, title, content, referenceType, referenceId, eventKey);
    }

    private void write(Long recipientUserId, NotificationType type, String title, String content,
                       String referenceType, Long referenceId, String eventKey) {
        int written = repository.insertIfAbsent(recipientUserId, type.name(), title, content, referenceType,
                referenceId, eventKey, Instant.now());
        if (written == 0) {
            log.debug("Duplicate notification ignored: type={}, recipientUserId={}, referenceType={}, referenceId={}",
                    type, recipientUserId, referenceType, referenceId);
        }
    }
}
