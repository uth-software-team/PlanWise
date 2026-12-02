package group16.webapp.modules.schedule.repository;

import group16.webapp.modules.schedule.domain.ScheduleOwnerLock;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;

public interface ScheduleOwnerLockRepository extends JpaRepository<ScheduleOwnerLock, Long> {

    /**
     * Creates the owner's lock row if it is missing, in the caller's transaction (PostgreSQL, and H2 in PostgreSQL
     * mode). A concurrent first use waits for the other inserter's commit or rollback, like any lock of this rank.
     */
    @Modifying
    @Query(value = "INSERT INTO schedule_owner_locks (user_id) VALUES (:userId) ON CONFLICT DO NOTHING",
            nativeQuery = true)
    int insertIfAbsent(@Param("userId") Long userId);

    /** SELECT ... FOR UPDATE of the owner's lock row. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select l from ScheduleOwnerLock l where l.userId = :userId")
    Optional<ScheduleOwnerLock> findForUpdate(@Param("userId") Long userId);
}
