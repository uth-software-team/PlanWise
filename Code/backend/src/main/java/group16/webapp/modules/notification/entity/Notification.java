package group16.webapp.modules.notification.entity;

import group16.webapp.common.entity.BaseEntity;
import group16.webapp.modules.notification.api.NotificationType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EntityListeners;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.data.jpa.domain.support.AuditingEntityListener;

import java.time.Instant;

/**
 * One in-app notification (V3 {@code notifications}, V16 {@code event_key}). Rows are created only by the native
 * idempotent insert in {@code NotificationRepository} and changed only by its conditional read updates, so this
 * entity is read-only for the application. The unique constraint mirrors V16 for the H2 test schema.
 */
@Entity
@Table(name = "notifications",
        uniqueConstraints = @UniqueConstraint(name = "uq_notifications_user_event_key",
                columnNames = {"user_id", "event_key"}))
@EntityListeners(AuditingEntityListener.class)
public class Notification extends BaseEntity {

    @Column(name = "user_id", nullable = false, updatable = false)
    private Long userId;

    @Enumerated(EnumType.STRING)
    @Column(name = "type", nullable = false, updatable = false, length = 40)
    private NotificationType type;

    @Column(name = "title", nullable = false, updatable = false)
    private String title;

    @Column(name = "content", updatable = false, columnDefinition = "TEXT")
    private String content;

    @Column(name = "reference_type", updatable = false, length = 24)
    private String referenceType;

    @Column(name = "reference_id", updatable = false)
    private Long referenceId;

    @Column(name = "event_key", updatable = false, length = 120)
    private String eventKey;

    @Column(name = "is_read", nullable = false)
    private boolean read;

    @Column(name = "read_at")
    private Instant readAt;

    @CreatedDate
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected Notification() {}

    public Long getUserId() { return userId; }
    public NotificationType getType() { return type; }
    public String getTitle() { return title; }
    public String getContent() { return content; }
    public String getReferenceType() { return referenceType; }
    public Long getReferenceId() { return referenceId; }
    public boolean isRead() { return read; }
    public Instant getReadAt() { return readAt; }
    public Instant getCreatedAt() { return createdAt; }
}
