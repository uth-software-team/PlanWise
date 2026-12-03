package group16.webapp.modules.groupevent.repository;

import group16.webapp.modules.groupevent.entity.GroupEventRequest;
import group16.webapp.modules.groupevent.entity.GroupEventRequestId;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface GroupEventRequestRepository extends JpaRepository<GroupEventRequest, GroupEventRequestId> {

    /**
     * Reserves the idempotency key inside the caller's transaction (PostgreSQL, and H2 in PostgreSQL mode). A
     * concurrent insert of the same key waits for the other transaction: after its commit this returns 0, after its
     * rollback this inserts. Returns 1 when the key was reserved, 0 when a committed row already exists.
     */
    @Modifying(flushAutomatically = true)
    @Query(value = "INSERT INTO group_event_requests (group_id, idempotency_key, request_hash) "
            + "VALUES (:groupId, :key, :hash) ON CONFLICT DO NOTHING", nativeQuery = true)
    int insertIfAbsent(@Param("groupId") Long groupId, @Param("key") String key, @Param("hash") String hash);

    /** Links the reserved key to the created event, in the same transaction. */
    @Modifying(flushAutomatically = true)
    @Query(value = "UPDATE group_event_requests SET event_id = :eventId "
            + "WHERE group_id = :groupId AND idempotency_key = :key", nativeQuery = true)
    int setEvent(@Param("groupId") Long groupId, @Param("key") String key, @Param("eventId") Long eventId);
}
