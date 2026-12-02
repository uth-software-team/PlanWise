package group16.webapp.common.util;

import static group16.webapp.common.util.DeadlineClassifier.Phase.DUE_NOW;
import static group16.webapp.common.util.DeadlineClassifier.Phase.LATER;
import static group16.webapp.common.util.DeadlineClassifier.Phase.NONE;
import static group16.webapp.common.util.DeadlineClassifier.Phase.OVERDUE;
import static group16.webapp.common.util.DeadlineClassifier.Phase.UPCOMING;
import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;

class DeadlineClassifierTests {

    private static final Instant NOW = Instant.parse("2026-12-01T10:00:00Z");

    @Test
    void classifiesEveryBoundaryExactly() {
        assertThat(DeadlineClassifier.classify(null, NOW)).isEqualTo(NONE);
        assertThat(DeadlineClassifier.classify(NOW.minusNanos(1), NOW)).isEqualTo(OVERDUE);
        assertThat(DeadlineClassifier.classify(NOW.minus(Duration.ofDays(30)), NOW)).isEqualTo(OVERDUE);
        assertThat(DeadlineClassifier.classify(NOW, NOW)).isEqualTo(DUE_NOW);
        assertThat(DeadlineClassifier.classify(NOW.plusNanos(1), NOW)).isEqualTo(UPCOMING);
        assertThat(DeadlineClassifier.classify(NOW.plus(Duration.ofHours(24)), NOW)).isEqualTo(UPCOMING);
        assertThat(DeadlineClassifier.classify(NOW.plus(Duration.ofHours(24)).plusNanos(1), NOW)).isEqualTo(LATER);
    }
}
