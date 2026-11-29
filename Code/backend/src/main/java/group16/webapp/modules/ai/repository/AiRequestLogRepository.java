package group16.webapp.modules.ai.repository;

import group16.webapp.modules.ai.entity.AiRequestLog;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface AiRequestLogRepository extends JpaRepository<AiRequestLog, Long> {

    List<AiRequestLog> findByUserIdOrderByIdAsc(Long userId);
}
