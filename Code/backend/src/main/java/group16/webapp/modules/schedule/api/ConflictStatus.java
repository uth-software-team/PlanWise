package group16.webapp.modules.schedule.api;

/** Lifecycle of a schedule conflict occurrence (V19): ACTIVE until the violation is gone, then RESOLVED. */
public enum ConflictStatus {
    ACTIVE,
    RESOLVED
}
