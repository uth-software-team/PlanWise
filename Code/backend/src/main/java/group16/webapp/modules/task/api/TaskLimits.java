package group16.webapp.modules.task.api;

/** Shared task input limits, used by every module that accepts task content (TV1 2026-12-08, audit TGE-10). */
public final class TaskLimits {

    /** Upper bound of {@code estimatedDurationMinutes} (one day); the lower bound is 1 (V4 CHECK). */
    public static final int ESTIMATED_DURATION_MAX_MINUTES = 1440;

    /**
     * Technical limit of the task hierarchy (TV1 2026-12-09, Q8): a root is level 1, the deepest allowed task is level
     * 64. There is no business limit. Not enforced yet: from PR-T03 the service rejects going deeper with an explicit
     * error (error code added in PR-T01), never truncating; the database has no depth constraint.
     */
    public static final int HIERARCHY_MAX_DEPTH = 64;

    private TaskLimits() {
    }
}
