package group16.webapp.modules.reminder.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

/** Persistent state of a background job (V20 {@code reminder_job_state}); written only by an insert-if-absent. */
@Entity
@Table(name = "reminder_job_state")
public class ReminderJobState {

    @Id
    @Column(name = "job_name", nullable = false, updatable = false, length = 64)
    private String jobName;

    /** The instant the job first ran. Overdue deadlines before it are never reminded. */
    @Column(name = "enabled_at", nullable = false, updatable = false)
    private Instant enabledAt;

    protected ReminderJobState() {}

    public String getJobName() { return jobName; }
    public Instant getEnabledAt() { return enabledAt; }
}
