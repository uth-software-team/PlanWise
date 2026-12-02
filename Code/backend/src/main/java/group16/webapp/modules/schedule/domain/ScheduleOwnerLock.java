package group16.webapp.modules.schedule.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/**
 * One row per schedule owner (V19 schedule_owner_locks). It carries no data: it is locked FOR UPDATE by Confirm and
 * by every writer of the owner's scheduling inputs, so they are serialized whether or not the owner has a draft.
 */
@Entity
@Table(name = "schedule_owner_locks")
public class ScheduleOwnerLock {

    @Id
    @Column(name = "user_id", nullable = false, updatable = false)
    private Long userId;

    protected ScheduleOwnerLock() {
    }

    public Long getUserId() {
        return userId;
    }
}
