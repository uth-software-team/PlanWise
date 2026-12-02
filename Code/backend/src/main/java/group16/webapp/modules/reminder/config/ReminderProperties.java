package group16.webapp.modules.reminder.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

import java.time.Duration;

/**
 * {@code app.reminders.*} (WP-6b). Defaults: the job is enabled and runs every 10 minutes, in batches of 100
 * candidates, at most 20 batches per run (the rest waits for the next run).
 */
@ConfigurationProperties("app.reminders")
public record ReminderProperties(
        @DefaultValue("true") boolean enabled,
        @DefaultValue("PT10M") Duration interval,
        @DefaultValue("100") int batchSize,
        @DefaultValue("20") int maxBatchesPerRun) {

    public ReminderProperties {
        if (interval == null || interval.isNegative() || interval.isZero()) {
            throw new IllegalStateException("app.reminders.interval must be positive");
        }
        if (batchSize < 1 || maxBatchesPerRun < 1) {
            throw new IllegalStateException("app.reminders.batch-size and max-batches-per-run must be positive");
        }
    }
}
