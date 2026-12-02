package group16.webapp.modules.schedule.repository;

import group16.webapp.modules.schedule.api.ConflictStatus;
import group16.webapp.modules.schedule.domain.ScheduleConflict;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface ScheduleConflictRepository extends JpaRepository<ScheduleConflict, Long> {

    List<ScheduleConflict> findByOwnerUserIdAndStatus(Long ownerUserId, ConflictStatus status);

    List<ScheduleConflict> findByOwnerUserIdAndStatusAndSessionIdIn(
            Long ownerUserId, ConflictStatus status, Collection<Long> sessionIds);

    List<ScheduleConflict> findBySessionIdInAndStatus(Collection<Long> sessionIds, ConflictStatus status);

    /** Owner-scoped read: another user's conflict is indistinguishable from a missing one (404). */
    Optional<ScheduleConflict> findByIdAndOwnerUserId(Long id, Long ownerUserId);
}
