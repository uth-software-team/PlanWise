package group16.webapp.common.util;

import java.time.Duration;
import java.time.Instant;

/**
 * The single rule that turns a deadline and "now" into a phase (WP-6). Used by the personal dashboard and the
 * deadline reminder job, always with a {@link java.time.Clock}-derived instant, so both agree at every boundary:
 * {@code deadline < now} is OVERDUE, {@code deadline == now} is DUE_NOW, {@code now < deadline <= now + 24h} is
 * UPCOMING and anything later is LATER. No deadline is NONE. Whether the task is still open (not COMPLETED, not
 * CANCELLED, not deleted) is the caller's decision.
 */
public final class DeadlineClassifier {

    public static final Duration UPCOMING_WINDOW = Duration.ofHours(24);

    public enum Phase {
        NONE, OVERDUE, DUE_NOW, UPCOMING, LATER
    }

    private DeadlineClassifier() {
    }

    public static Phase classify(Instant deadline, Instant now) {
        if (deadline == null) {
            return Phase.NONE;
        }
        int cmp = deadline.compareTo(now);
        if (cmp < 0) {
            return Phase.OVERDUE;
        }
        if (cmp == 0) {
            return Phase.DUE_NOW;
        }
        return deadline.compareTo(now.plus(UPCOMING_WINDOW)) <= 0 ? Phase.UPCOMING : Phase.LATER;
    }
}
