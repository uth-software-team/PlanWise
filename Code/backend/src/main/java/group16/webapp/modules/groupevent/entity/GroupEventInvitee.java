package group16.webapp.modules.groupevent.entity;

import group16.webapp.common.entity.BaseEntity;
import group16.webapp.modules.groupevent.api.InviteeStatus;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EntityListeners;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.data.jpa.domain.support.AuditingEntityListener;

import java.time.Instant;

/** One invited member of an event (V21 {@code group_event_invitees}, unique per event and user). */
@Entity
@Table(name = "group_event_invitees")
@EntityListeners(AuditingEntityListener.class)
public class GroupEventInvitee extends BaseEntity {

    @Column(name = "event_id", nullable = false, updatable = false)
    private Long eventId;

    @Column(name = "user_id", nullable = false, updatable = false)
    private Long userId;

    @Enumerated(EnumType.STRING)
    @Column(name = "response", nullable = false, length = 16)
    private InviteeStatus response;

    @Column(name = "responded_at")
    private Instant respondedAt;

    @CreatedDate
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected GroupEventInvitee() {}

    public GroupEventInvitee(Long eventId, Long userId) {
        this.eventId = eventId;
        this.userId = userId;
        this.response = InviteeStatus.PENDING;
    }

    public void respond(InviteeStatus response, Instant now) {
        this.response = response;
        this.respondedAt = now;
    }

    /** The membership ended: the invitation can no longer be answered and reserves nothing. */
    public void withdraw() {
        this.response = InviteeStatus.WITHDRAWN;
    }

    public Long getEventId() { return eventId; }
    public Long getUserId() { return userId; }
    public InviteeStatus getResponse() { return response; }
    public Instant getRespondedAt() { return respondedAt; }
}
