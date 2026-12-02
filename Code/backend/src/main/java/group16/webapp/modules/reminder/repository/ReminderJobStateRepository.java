package group16.webapp.modules.reminder.repository;

import group16.webapp.modules.reminder.entity.ReminderJobState;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;

public interface ReminderJobStateRepository extends JpaRepository<ReminderJobState, String> {

    /** Atomic: the first caller wins, every later or concurrent call is a no-op (returns 0). */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(nativeQuery = true, value = """
            INSERT INTO reminder_job_state (job_name, enabled_at) VALUES (:jobName, :enabledAt)
            ON CONFLICT DO NOTHING
            """)
    int insertIfAbsent(@Param("jobName") String jobName, @Param("enabledAt") Instant enabledAt);
}
