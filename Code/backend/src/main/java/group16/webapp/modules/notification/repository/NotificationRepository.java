package group16.webapp.modules.notification.repository;

import group16.webapp.modules.notification.entity.Notification;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;

public interface NotificationRepository extends JpaRepository<Notification, Long> {

    /**
     * Atomic idempotent insert: a repeated (user_id, event_key) is skipped by the V16 unique constraint without
     * aborting the surrounding transaction. Returns 1 when a row was written, 0 for a duplicate delivery.
     * A different failure (for example an unknown user) still throws and rolls the caller back.
     */
    @Modifying
    @Query(nativeQuery = true, value = """
            INSERT INTO notifications
                (user_id, type, title, content, reference_type, reference_id, event_key, is_read, created_at)
            VALUES (:userId, :type, :title, :content, :referenceType, :referenceId, :eventKey, FALSE, :createdAt)
            ON CONFLICT DO NOTHING
            """)
    int insertIfAbsent(@Param("userId") Long userId, @Param("type") String type, @Param("title") String title,
                       @Param("content") String content, @Param("referenceType") String referenceType,
                       @Param("referenceId") Long referenceId, @Param("eventKey") String eventKey,
                       @Param("createdAt") Instant createdAt);

    Page<Notification> findByUserId(Long userId, Pageable pageable);

    long countByUserIdAndReadFalse(Long userId);

    boolean existsByIdAndUserId(Long id, Long userId);

    /** Unread to read for one recipient; a repeated or concurrent call matches no row and keeps the first readAt. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE Notification n SET n.read = TRUE, n.readAt = :now "
            + "WHERE n.id = :id AND n.userId = :userId AND n.read = FALSE")
    int markRead(@Param("id") Long id, @Param("userId") Long userId, @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE Notification n SET n.read = TRUE, n.readAt = :now WHERE n.userId = :userId AND n.read = FALSE")
    int markAllRead(@Param("userId") Long userId, @Param("now") Instant now);
}
