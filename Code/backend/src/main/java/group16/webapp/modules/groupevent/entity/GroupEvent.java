package group16.webapp.modules.groupevent.entity;

import group16.webapp.common.entity.AuditableEntity;
import group16.webapp.modules.groupevent.api.GroupEventStatus;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;

import java.time.Instant;

/** A shared group event (V21 {@code group_events}). {@code organizerUserId} is the creator at that time. */
@Entity
@Table(name = "group_events")
public class GroupEvent extends AuditableEntity {

    @Column(name = "group_id", nullable = false, updatable = false)
    private Long groupId;

    @Column(name = "organizer_user_id", nullable = false, updatable = false)
    private Long organizerUserId;

    @Column(name = "title", nullable = false, length = 120, updatable = false)
    private String title;

    @Column(name = "description", columnDefinition = "TEXT", updatable = false)
    private String description;

    @Column(name = "url", length = 2048, updatable = false)
    private String url;

    @Column(name = "start_at", nullable = false, updatable = false)
    private Instant startAt;

    @Column(name = "end_at", nullable = false, updatable = false)
    private Instant endAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private GroupEventStatus status;

    @Column(name = "cancelled_at")
    private Instant cancelledAt;

    protected GroupEvent() {}

    public GroupEvent(Long groupId, Long organizerUserId, String title, String description, String url,
                      Instant startAt, Instant endAt) {
        this.groupId = groupId;
        this.organizerUserId = organizerUserId;
        this.title = title;
        this.description = description;
        this.url = url;
        this.startAt = startAt;
        this.endAt = endAt;
        this.status = GroupEventStatus.SCHEDULED;
    }

    public void cancel(Instant now) {
        this.status = GroupEventStatus.CANCELLED;
        this.cancelledAt = now;
    }

    public Long getGroupId() { return groupId; }
    public Long getOrganizerUserId() { return organizerUserId; }
    public String getTitle() { return title; }
    public String getDescription() { return description; }
    public String getUrl() { return url; }
    public Instant getStartAt() { return startAt; }
    public Instant getEndAt() { return endAt; }
    public GroupEventStatus getStatus() { return status; }
    public Instant getCancelledAt() { return cancelledAt; }
}
