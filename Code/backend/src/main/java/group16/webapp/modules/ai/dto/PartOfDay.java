package group16.webapp.modules.ai.dto;

import java.time.LocalTime;

/**
 * Parts of a day in the account time zone (TV1 2026-12-03): used only when the user names one. EVENING ends at 23:00.
 */
public enum PartOfDay {
    MORNING(LocalTime.of(6, 0), LocalTime.of(12, 0)),
    AFTERNOON(LocalTime.of(12, 0), LocalTime.of(18, 0)),
    EVENING(LocalTime.of(18, 0), LocalTime.of(23, 0));

    private final LocalTime start;
    private final LocalTime end;

    PartOfDay(LocalTime start, LocalTime end) {
        this.start = start;
        this.end = end;
    }

    public LocalTime start() {
        return start;
    }

    public LocalTime end() {
        return end;
    }
}
