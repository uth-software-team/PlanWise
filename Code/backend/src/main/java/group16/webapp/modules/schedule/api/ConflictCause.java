package group16.webapp.modules.schedule.api;

/** The write that made a conflict appear (V19 {@code schedule_conflicts.cause}). */
public enum ConflictCause {
    TASK_UPDATE,
    FIXED_EVENT,
    AVAILABILITY,
    TIMEZONE
}
