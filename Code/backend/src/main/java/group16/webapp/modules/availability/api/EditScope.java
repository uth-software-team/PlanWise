package group16.webapp.modules.availability.api;

/** Which occurrences of a recurring personal event an edit or delete applies to (E1). */
public enum EditScope {
    /** Every occurrence that has not started yet; occurrences that already happened are kept as they were. */
    ALL,
    /** One occurrence, identified by its occurrence key. */
    THIS_ONLY,
    /** The identified occurrence and every later one (the series is split there). */
    THIS_AND_FOLLOWING
}
