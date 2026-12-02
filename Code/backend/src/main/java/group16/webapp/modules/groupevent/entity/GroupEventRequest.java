package group16.webapp.modules.groupevent.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;

import java.time.Instant;

/**
 * The idempotency record of one create request (V21 {@code group_event_requests}). It is written only through the
 * repository's native statements (insert-if-absent, set event); this mapping reads the committed row.
 */
@Entity
@Table(name = "group_event_requests")
@IdClass(GroupEventRequestId.class)
public class GroupEventRequest {

    @Id
    @Column(name = "group_id", nullable = false, updatable = false)
    private Long groupId;

    @Id
    @Column(name = "idempotency_key", nullable = false, length = 64, updatable = false)
    private String idempotencyKey;

    @Column(name = "request_hash", nullable = false, length = 64, updatable = false)
    private String requestHash;

    @Column(name = "event_id")
    private Long eventId;

    @Column(name = "created_at", insertable = false, updatable = false)
    private Instant createdAt;

    protected GroupEventRequest() {}

    public Long getGroupId() { return groupId; }
    public String getIdempotencyKey() { return idempotencyKey; }
    public String getRequestHash() { return requestHash; }
    public Long getEventId() { return eventId; }
}
