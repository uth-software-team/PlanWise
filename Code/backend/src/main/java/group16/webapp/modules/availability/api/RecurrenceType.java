package group16.webapp.modules.availability.api;

/** Fixed-event recurrence (ERD RecurrenceType, E2): one occurrence, every week on one weekday, or a custom series (every N days/weeks/months). */
public enum RecurrenceType {
    ONCE,
    WEEKLY,
    CUSTOM
}
