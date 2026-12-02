package group16.webapp.modules.reminder.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * The single scheduled trigger of {@link DeadlineReminderService} (WP-6b): a fixed delay after each run, 10 minutes by
 * default ({@code app.reminders.interval}). Off when {@code app.reminders.enabled=false}.
 */
@Component
@ConditionalOnProperty(prefix = "app.reminders", name = "enabled", havingValue = "true", matchIfMissing = true)
public class DeadlineReminderJob {

    private static final Logger log = LoggerFactory.getLogger(DeadlineReminderJob.class);

    private final DeadlineReminderService service;

    public DeadlineReminderJob(DeadlineReminderService service) {
        this.service = service;
    }

    @Scheduled(fixedDelayString = "${app.reminders.interval:PT10M}",
            initialDelayString = "${app.reminders.initial-delay:PT1M}")
    public void run() {
        try {
            DeadlineReminderService.RunResult result = service.runOnce();
            log.info("Deadline reminders: sent={}, skipped={}, failed={}", result.sent(), result.skipped(),
                    result.failed());
        } catch (RuntimeException e) {
            // The next run retries; never let one failure stop the schedule.
            log.warn("Deadline reminder run failed: {}", e.getClass().getSimpleName());
        }
    }
}
