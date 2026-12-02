package group16.webapp.modules.reminder.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Registers the settings; scheduling is switched on only while {@code app.reminders.enabled} is true. */
@Configuration
@EnableConfigurationProperties(ReminderProperties.class)
public class ReminderConfig {

    @Configuration
    @EnableScheduling
    @ConditionalOnProperty(prefix = "app.reminders", name = "enabled", havingValue = "true", matchIfMissing = true)
    static class SchedulingConfig {
    }
}
