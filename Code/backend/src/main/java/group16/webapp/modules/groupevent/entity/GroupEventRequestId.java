package group16.webapp.modules.groupevent.entity;

import java.io.Serializable;
import java.util.Objects;

/** Primary key of {@code group_event_requests}. */
public class GroupEventRequestId implements Serializable {

    private Long groupId;
    private String idempotencyKey;

    protected GroupEventRequestId() {}

    public GroupEventRequestId(Long groupId, String idempotencyKey) {
        this.groupId = groupId;
        this.idempotencyKey = idempotencyKey;
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof GroupEventRequestId other
                && Objects.equals(groupId, other.groupId) && Objects.equals(idempotencyKey, other.idempotencyKey);
    }

    @Override
    public int hashCode() {
        return Objects.hash(groupId, idempotencyKey);
    }
}
