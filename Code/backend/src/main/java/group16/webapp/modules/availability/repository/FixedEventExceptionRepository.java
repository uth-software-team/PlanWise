package group16.webapp.modules.availability.repository;

import group16.webapp.modules.availability.entity.FixedEventExceptionEntity;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface FixedEventExceptionRepository extends JpaRepository<FixedEventExceptionEntity, Long> {

    List<FixedEventExceptionEntity> findByFixedEventIdIn(Collection<Long> fixedEventIds);

    List<FixedEventExceptionEntity> findByFixedEventId(Long fixedEventId);

    Optional<FixedEventExceptionEntity> findByFixedEventIdAndOriginalStartAt(Long fixedEventId, Instant originalStartAt);
}
